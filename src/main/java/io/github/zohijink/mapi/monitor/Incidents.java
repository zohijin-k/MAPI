package io.github.zohijink.mapi.monitor;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Keeps what was detected, the likely cause, and what MAPI did before the next automatic success. */
@RestController
public class Incidents {
    public record Incident(long id, long endpoint, String name, String environment, String path, String kind,
                           String failure, Integer status, String cause, List<String> related,
                           Instant openedAt, long openedRun, Instant closedAt, Long closedRun,
                           String resolution, boolean interrupted, int failures, boolean momentary, long event,
                           String reason) {}
    /** The incident that began a group: its opening run and time. */
    public record First(long run, Instant at) {}
    public record Step(Instant at, String type, String result, Long run) {}
    public record Detail(Incident incident, List<Step> steps) {}

    // Same source routes as MonitorCatalog.sourceProbe. Stored rows outlive the allowlist.
    private static final String SCOPE = """
            case when i.failure in ('NETWORK_ERROR','TIMEOUT')
                   then case when s.environment='Local' then 'LOCAL' else 'EXTERNAL' end
                 when i.failure='UNHEALTHY' and s.environment='Local' and e.kind='HEALTH'
                   and s.origin ~ '^http://127[.]0[.]0[.]1:1870[1-4]$' then 'SOURCE' end
            """;
    private static final String PROBE = """
            case when s.environment<>'Local' then null
                 when s.origin ~ '^http://127[.]0[.]0[.]1:1870[1-4]$' then 'stepnav'
                 when s.origin ~ '^http://127[.]0[.]0[.]1:1871[1-5]$' then 'eaai' end
            """;

    // The network goes down up to a minute before the Mac stops, and needs a moment
    // after waking. One failure while it was awake means that sleep isn't the cause.
    // Neither is it when the server answered with an error.
    private static final String SLEPT = """
            a.scope='EXTERNAL' and not exists (
                select from observation f where f.endpoint_id=a.endpoint_id and f.automatic
                  and f.run_state='COMPLETED' and f.failure is not null and f.failure<>'BODY_TOO_LARGE'
                  and f.id>=a.opened_run and (a.closed_run is null or f.id<a.closed_run)
                  and (f.failure not in ('NETWORK_ERROR','TIMEOUT') or not exists (select from host_sleep h
                    where f.requested_at<h.ended+interval '30 seconds'
                      and f.requested_at+f.duration_ms*interval '1 millisecond'>h.began-interval '1 minute')))
            """;

    // Checks are staggered, so a shared failure is only visible once the second
    // project fails. Reclassify neighbours opened within five minutes both ways.
    // A project registered again at a new address isn't independent evidence.
    // Sources share one companion but are checked minutes apart. The later one belongs
    // to the same failure when its first check since then failed while it was going on.
    private static final String FOLLOWS = """
            (y.opened_at between x.opened_at and x.opened_at+interval '1 hour'
             and (x.closed_at is null or x.closed_at>y.opened_at)
             and not exists(select from observation o where o.endpoint_id=y.endpoint_id and o.automatic
               and o.requested_at>x.opened_at and o.id<y.opened_run))
            """;
    private static final String CLASSIFY = """
            with scoped as (
                select i.id,i.opened_at,i.closed_at,i.endpoint_id,i.opened_run,i.closed_run,lower(p.name) as name,%s as scope
                from incident i join monitored_endpoint e on e.id=i.endpoint_id
                join monitored_service s on s.id=e.service_id
                join monitor_project p on p.id=s.project_id
                where i.opened_at>=?::timestamptz-interval '2 hours'
            ), linked as (
                select a.id,a.scope,coalesce(%s,false) as slept,
                  array(select b.id from scoped b where b.scope=a.scope and b.name<>a.name
                    and (b.opened_at between a.opened_at-interval '5 minutes' and a.opened_at+interval '5 minutes'
                      or (a.scope='SOURCE' and (%s or %s)))
                    order by b.id) as related
                from scoped a where a.opened_at>=?::timestamptz-interval '1 hour'
            )
            update incident i set related=l.related, cause=case
                when l.scope='LOCAL' then 'LOCAL_RUNTIME'
                when l.slept then 'HOST_SLEEP'
                when l.scope='EXTERNAL' and l.related<>'{}' then 'SHARED_NETWORK'
                when l.scope='SOURCE' and l.related<>'{}' then 'SHARED_PROBE'
                when l.scope='SOURCE' then 'SOURCE_STATUS'
                when i.failure='TIMEOUT' then 'TARGET_SLOW'
                when i.failure='NETWORK_ERROR' then 'TARGET_UNREACHABLE'
                when i.failure='UNHEALTHY' then 'DEPENDENCY'
                when i.failure in ('INVALID_JSON','INVALID_HTML') then 'RESPONSE_FORMAT'
                when i.status=429 then 'RATE_LIMITED'
                when i.status in (401,403) then 'ACCESS_DENIED'
                when i.status in (404,410) or i.status between 300 and 399 then 'ROUTE_CHANGED'
                when i.status>=500 then 'SERVER_ERROR'
                else 'UNCLASSIFIED' end
            from linked l where l.id=i.id
              and (i.cause is null or i.related<>l.related or (i.cause='HOST_SLEEP')<>l.slept)
            """.formatted(SCOPE,SLEPT,FOLLOWS.replace("x.","a.").replace("y.","b."),
                    FOLLOWS.replace("x.","b.").replace("y.","a."));

    // A 502-504 retry only asks again, so it never counts as a repair. A restart
    // counts only for a probe that had stopped answering.
    private static final String SETTLE = """
            update incident i set resolution=case
                when r.attempts=2 and r.first_status=200 then 'SOURCE_REFRESH'
                when i.failure in ('NETWORK_ERROR','TIMEOUT') and exists (
                    select from probe_event p where p.state='RECOVERED' and p.probe=%s
                      and p.at between i.opened_at and i.closed_at) then 'PROBE_RESTART'
                else 'UNASSISTED' end
            from observation r, monitored_endpoint e, monitored_service s
            where r.id=i.closed_run and e.id=i.endpoint_id and s.id=e.service_id and i.resolution is null
            """.formatted(PROBE);

    private static final String LIST = """
            select i.*,p.name,s.environment,e.path,e.kind,
              array(select distinct rp.name from incident ri
                    join monitored_endpoint re on re.id=ri.endpoint_id
                    join monitored_service rs on rs.id=re.service_id
                    join monitor_project rp on rp.id=rs.project_id
                    where ri.id=any(i.related) order by rp.name) as related_names,
              (select count(*) from observation f where f.endpoint_id=i.endpoint_id and f.automatic
                 and f.failure is not null and f.failure<>'BODY_TOO_LARGE'
                 and f.id>=i.opened_run and (i.closed_run is null or f.id<i.closed_run)) as failures,
              -- Only an automatic recheck keeps the due time of the run that failed.
              -- Recovery at a later recheck was a real interruption, not a blip.
              exists(select from observation a join observation c on c.next_due=a.next_due
                 where a.id=i.opened_run and c.id=i.closed_run
                   and not exists(select from observation m where m.endpoint_id=i.endpoint_id
                     and m.automatic and m.id>a.id and m.id<c.id)) as momentary
            from incident i join monitored_endpoint e on e.id=i.endpoint_id
            join monitored_service s on s.id=e.service_id join monitor_project p on p.id=s.project_id
            """;

    private final JdbcTemplate db;
    private final ProbeWatch probes;

    public Incidents(JdbcTemplate db, ProbeWatch probes) {
        this.db=db;
        this.probes=probes;
    }

    // Runs inside the transaction that completes the observation.
    void record(long run) {
        var rows = db.queryForList("""
                select endpoint_id,requested_at,failure,status from observation
                where id=? and automatic and run_state='COMPLETED'
                  and failure is distinct from 'BODY_TOO_LARGE' and (complete or failure is not null)
                """,run);
        if (rows.isEmpty()) return;
        var r = rows.getFirst();
        var at = (Timestamp)r.get("requested_at");
        if (r.get("failure")==null) {
            if (db.update("update incident set closed_run=?,closed_at=? where endpoint_id=? and closed_at is null",
                    run,at,r.get("endpoint_id"))==0) return;
            importProbeEvents();
            db.update(SETTLE);
        } else if (db.update("""
                insert into incident(endpoint_id,opened_run,opened_at,failure,status) values(?,?,?,?,?)
                on conflict (endpoint_id) where closed_at is null do nothing
                """,r.get("endpoint_id"),run,at,r.get("failure"),r.get("status"))==1) {
            classify(at);
        } else {
            // This failure may show that the outage goes on while the Mac is awake.
            db.queryForList("select opened_at from incident where endpoint_id=? and closed_at is null and cause='HOST_SLEEP'",
                    Timestamp.class,r.get("endpoint_id")).forEach(this::classify);
        }
        if ("UNHEALTHY".equals(r.get("failure"))) keepReason((long)r.get("endpoint_id"));
    }

    // Keep the first reason that was saved while the source was failing.
    private void keepReason(long endpoint) {
        db.queryForList("""
                select s.origin from incident i join monitored_endpoint e on e.id=i.endpoint_id
                join monitored_service s on s.id=e.service_id
                where i.endpoint_id=? and i.closed_at is null and i.reason is null and i.failure='UNHEALTHY'
                  and s.environment='Local' and e.kind='HEALTH' and %s is not null
                """.formatted(PROBE),String.class,endpoint).forEach(origin -> {
            probes.refresh();
            probes.fault(origin).ifPresent(reason ->
                    db.update("update incident set reason=? where endpoint_id=? and closed_at is null",reason,endpoint));
        });
    }

    /** Explain incidents opened since an hour before the given time. */
    void classify(Timestamp at) {
        // A new failure and a detected sleep may both update the same neighbours.
        db.queryForList("select pg_advisory_xact_lock(hashtext('incident.classify'))");
        db.update(CLASSIFY,at,at);
    }

    /** Explain incidents migrated from earlier observations. */
    @EventListener(ApplicationReadyEvent.class)
    public void reconcile() {
        importProbeEvents();
        if (Boolean.TRUE.equals(db.queryForObject("select exists(select from incident where cause is null)",Boolean.class))) {
            classify(Timestamp.from(Instant.EPOCH));
        }
        db.update(SETTLE);
    }

    @Scheduled(fixedDelay=60000, initialDelay=60000)
    public void importProbeEvents() {
        probes.refresh();
        for (var probe : probes.statuses())
            for (var event : probe.events())
                db.update("insert into probe_event(probe,at,state) values(?,?,?) on conflict do nothing",
                        probe.name(),Timestamp.from(Instant.ofEpochSecond(event.at())),event.state().name());
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var time = rs.getTimestamp(column);
        return time==null ? null : time.toInstant();
    }

    private static Incident incident(ResultSet rs, Map<Long,First> events) throws SQLException {
        var first = events.get(rs.getLong("opened_run"));
        return new Incident(rs.getLong("id"),rs.getLong("endpoint_id"),rs.getString("name"),
                rs.getString("environment"),rs.getString("path"),rs.getString("kind"),rs.getString("failure"),
                rs.getObject("status",Integer.class),rs.getString("cause"),
                List.of((String[])rs.getArray("related_names").getArray()),
                instant(rs,"opened_at"),rs.getLong("opened_run"),instant(rs,"closed_at"),
                rs.getObject("closed_run",Long.class),rs.getString("resolution"),rs.getBoolean("interrupted"),
                rs.getInt("failures"),rs.getBoolean("momentary"),first==null ? rs.getLong("opened_run") : first.run(),
                rs.getString("reason"));
    }

    /** Connections cut off by sleep stay in the ledger, but nobody has to look at them. */
    static boolean counts(Incident i) { return !"HOST_SLEEP".equals(i.cause()); }

    /**
     * Incidents with one likely cause count as one. Maps the opening run of each to the
     * first of its group: failures the classifier linked, and paths of one service that
     * failed together. Incidents closed long before the period are left out.
     */
    Map<Long,First> events(Instant since) {
        var first = new TreeMap<Long,First>();
        var root = new HashMap<Long,Long>();
        var from = Timestamp.from(since);
        db.query(MEMBERS+"select opened_run,opened_at from member",rs -> {
            long run = rs.getLong(1);
            first.put(run,new First(run,rs.getTimestamp(2).toInstant()));
            root.put(run,run);
        },from);
        db.query(MEMBERS+PAIRS,rs -> {
            // An incident opened between the two queries waits for the next read.
            if (!root.containsKey(rs.getLong(1)) || !root.containsKey(rs.getLong(2))) return;
            long a = find(root,rs.getLong(1)), b = find(root,rs.getLong(2));
            root.put(Math.max(a,b),Math.min(a,b));
        },from);
        first.replaceAll((run,own) -> first.get(find(root,run)));
        return first;
    }

    private static long find(Map<Long,Long> root, long run) {
        while (root.get(run)!=run) run = root.get(run);
        return run;
    }

    private static final String MEMBERS = """
            with member as (
                select i.id,i.opened_run,i.opened_at,i.related,i.cause,i.failure,e.service_id
                from incident i join monitored_endpoint e on e.id=i.endpoint_id
                join monitored_service s on s.id=e.service_id
                where s.state<>'DELETED' and i.cause is distinct from 'HOST_SLEEP'
                  and (i.closed_at is null or i.closed_at>=?::timestamptz-interval '1 hour')
            )
            """;
    private static final String PAIRS = """
            select a.opened_run,b.opened_run from member a join member b on b.id=any(a.related)
            union all
            select a.opened_run,b.opened_run from member a join member b on b.service_id=a.service_id
              and b.opened_run>a.opened_run and b.opened_at<=a.opened_at+interval '5 minutes'
              and (b.cause=a.cause or (a.failure in ('NETWORK_ERROR','TIMEOUT') and b.failure in ('NETWORK_ERROR','TIMEOUT')))
            """;

    /** Incidents still open or closed within the period, newest first. */
    @GetMapping("/api/monitor/incidents")
    public List<Incident> list(@RequestParam(defaultValue="7") int days) {
        if (days<1 || days>90) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var since = Instant.now().minus(Duration.ofDays(days));
        var events = events(since);
        return db.query(LIST+"""
                where s.state<>'DELETED' and (i.closed_at is null or i.closed_at>=?)
                order by i.opened_at desc,i.id desc limit 200
                """,(rs,i) -> incident(rs,events),Timestamp.from(since));
    }

    @GetMapping("/api/monitor/incidents/{id}")
    public Detail get(@PathVariable long id) {
        var events = events(Instant.EPOCH);
        var incident = db.query(LIST+"where i.id=?",(rs,i) -> incident(rs,events),id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        var steps = db.query("""
                select o.requested_at as at,
                  case when not o.automatic then 'MANUAL_CHECK'
                       when o.attempts=1 then 'AUTO_RECHECK'
                       when o.first_status=200 then 'SOURCE_REFRESH' else 'HTTP_RETRY' end as type,
                  case when o.run_state='UNKNOWN' then 'UNKNOWN'
                       when o.failure='BODY_TOO_LARGE' or (o.failure is null and not o.complete) then 'PARTIAL'
                       when o.failure is null then 'OK' else 'FAILED' end as result, o.id as run
                from incident i join observation o on o.endpoint_id=i.endpoint_id
                  and o.id>=i.opened_run and (i.closed_run is null or o.id<=i.closed_run)
                join observation a on a.id=i.opened_run
                where i.id=? and o.run_state<>'RUNNING'
                  and (o.attempts=2 or not o.automatic or (o.id<>a.id and o.next_due=a.next_due))
                union all
                select v.at,'PROBE_WATCH',v.state,null from incident i
                join monitored_endpoint e on e.id=i.endpoint_id join monitored_service s on s.id=e.service_id
                join probe_event v on v.probe=%s
                  and v.at>=i.opened_at and (i.closed_at is null or v.at<=i.closed_at)
                where i.id=?
                order by at,run limit 200
                """.formatted(PROBE),(rs,i) -> new Step(instant(rs,"at"),rs.getString("type"),
                rs.getString("result"),rs.getObject("run",Long.class)),id,id);
        return new Detail(incident,steps);
    }
}
