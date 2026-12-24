package io.github.zohijink.mapi.monitor;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

/** What happened over the last 24 hours. The dashboard supplies the current state. */
@RestController
public class Briefing {
    /** Incidents that failed together are told as one event. */
    public record Event(List<String> names, int paths, String kind, String failure, Integer status, String cause,
                        Instant start, Instant end, String resolution, boolean momentary, boolean interrupted,
                        long run) {}
    public record Slow(long endpoint, String name, String kind, int count, long worstMs, Instant at, long run) {}
    public record Repair(Instant at, String type, String name, String result, Long run) {}
    public record Gap(Instant from, Instant to) {}
    public record Summary(Instant since, Instant until, int incidents, int unassisted, int momentary, int carried,
                          int repaired, List<Event> events, List<Slow> slow, List<Repair> repairs,
                          Integer gapMinutes, List<Gap> gaps) {}

    private final JdbcTemplate db;
    private final Incidents incidents;

    public Briefing(JdbcTemplate db, Incidents incidents) {
        this.db=db;
        this.incidents=incidents;
    }

    @GetMapping("/api/monitor/briefing")
    public Summary briefing() {
        Instant until=Instant.now(), since=until.minus(Duration.ofDays(1));
        var from=Timestamp.from(since);
        var all=incidents.list(1);
        // Same definition as the operations report: only incidents that began in the period.
        var fresh=all.stream().filter(i -> !i.openedAt().isBefore(since)).toList();
        var repairs=repairs(from);
        Integer shortest=db.queryForObject("""
                select min(e.minutes) from monitored_endpoint e join monitored_service s on s.id=e.service_id
                where s.state='ACTIVE' and s.automatic and e.verified and e.minutes>0
                """,Integer.class);
        Integer threshold=shortest==null ? null : 2*shortest;
        return new Summary(since,until,fresh.size(),
                (int)fresh.stream().filter(i -> "UNASSISTED".equals(i.resolution())).count(),
                (int)fresh.stream().filter(Incidents.Incident::momentary).count(),all.size()-fresh.size(),
                (int)repairs.stream().filter(r -> "OK".equals(r.result())).count(),
                events(all),slow(from),repairs,threshold,threshold==null ? List.of() : gaps(since,until,threshold));
    }

    private List<Event> events(List<Incidents.Incident> all) {
        var groups=new LinkedHashMap<Long,List<Incidents.Incident>>();
        var root=new HashMap<Long,Long>();
        for (var i:all) root.put(i.id(),i.id());
        db.query("select id,unnest(related) as peer from incident where id=any(?)",rs -> {
            long a=find(root,rs.getLong("id")), peer=rs.getLong("peer");
            if (root.containsKey(peer)) root.put(a,find(root,peer));
        },(Object)all.stream().map(Incidents.Incident::id).toArray(Long[]::new));
        for (var i:all) groups.computeIfAbsent(find(root,i.id()),k -> new ArrayList<>()).add(i);
        return groups.values().stream().map(Briefing::event)
                .sorted(Comparator.comparing((Event e) -> e.end()!=null)
                        .thenComparing(Event::start,Comparator.reverseOrder())).toList();
    }

    private static long find(Map<Long,Long> root, long id) {
        while (root.get(id)!=id) id=root.get(id);
        return id;
    }

    // Newest first in, so the last member is the one that failed first.
    private static Event event(List<Incidents.Incident> group) {
        var first=group.getLast();
        boolean open=group.stream().anyMatch(i -> i.closedAt()==null);
        // Name a repair only when it explains every member.
        var resolutions=group.stream().map(Incidents.Incident::resolution).distinct().toList();
        // Sleep explains the event only when it explains every member.
        var cause=group.reversed().stream().map(Incidents.Incident::cause).filter(c -> c!=null && !"HOST_SLEEP".equals(c))
                .findFirst().orElse(first.cause());
        return new Event(group.reversed().stream().map(Incidents.Incident::name).distinct().toList(),group.size(),
                first.kind(),first.failure(),first.status(),cause,first.openedAt(),
                open ? null : group.stream().map(Incidents.Incident::closedAt).max(Comparator.naturalOrder()).get(),
                open ? null : resolutions.size()==1 ? resolutions.getFirst() : "MIXED",
                group.stream().allMatch(Incidents.Incident::momentary),
                group.stream().anyMatch(Incidents.Incident::interrupted),first.openedRun());
    }

    // A retried run includes its wait, so it isn't evidence of a slow service.
    private List<Slow> slow(Timestamp since) {
        return db.query("""
                select e.id,p.name,e.kind,count(*) as times,max(o.duration_ms) as worst,
                       max(o.requested_at) as at,max(o.id) as run
                from observation o join monitored_endpoint e on e.id=o.endpoint_id
                join monitored_service s on s.id=e.service_id and s.state<>'DELETED'
                join monitor_project p on p.id=s.project_id
                where o.requested_at>=? and o.automatic and o.run_state='COMPLETED' and o.failure is null
                  and o.complete and o.attempts=1 and o.duration_ms>%s
                group by e.id,p.name,e.kind order by max(o.requested_at) desc
                """.formatted(Observer.LATENCY_TARGET),(rs,i) -> new Slow(rs.getLong("id"),rs.getString("name"),
                rs.getString("kind"),rs.getInt("times"),rs.getLong("worst"),rs.getTimestamp("at").toInstant(),
                rs.getLong("run")),since);
    }

    // Read actions directly: a probe can be restarted without any path being down.
    private List<Repair> repairs(Timestamp since) {
        return db.query("""
                select at,'PROBE_RESTART' as type,probe as name,
                       case state when 'RECOVERED' then 'OK' else 'FAILED' end as result,null::bigint as run
                from probe_event where at>=? and state in ('RECOVERED','FAILED')
                union all
                select o.requested_at,'SOURCE_REFRESH',p.name,
                       case when o.failure is null and o.complete then 'OK' else 'FAILED' end,o.id
                from observation o join monitored_endpoint e on e.id=o.endpoint_id
                join monitored_service s on s.id=e.service_id and s.state<>'DELETED'
                join monitor_project p on p.id=s.project_id
                where o.requested_at>=? and o.automatic and o.run_state='COMPLETED'
                  and o.attempts=2 and o.first_status=200
                order by at desc
                """,(rs,i) -> new Repair(rs.getTimestamp("at").toInstant(),rs.getString("type"),rs.getString("name"),
                rs.getString("result"),rs.getObject("run",Long.class)),since,since);
    }

    // No automatic run anywhere for two of the shortest intervals: the Mac was
    // asleep, or MAPI was stopped or paused. A new installation has no gap before its first run.
    private List<Gap> gaps(Instant since, Instant until, int minutes) {
        var start=Timestamp.from(since);
        var end=Timestamp.from(until);
        return db.query("""
                with runs as (
                    select requested_at as at from observation where automatic and requested_at<=? and requested_at>=coalesce(
                        (select max(requested_at) from observation where automatic and requested_at<?),?)
                    union all select ?::timestamptz
                ), pairs as (
                    select greatest(lag(at) over (order by at),?) as began,at,lag(at) over (order by at) as prior from runs
                )
                select began,at from pairs
                where prior is not null and at-began>?*interval '1 minute' order by at
                """,(rs,i) -> new Gap(rs.getTimestamp("began").toInstant(),rs.getTimestamp("at").toInstant()),
                end,start,start,end,start,minutes);
    }
}
