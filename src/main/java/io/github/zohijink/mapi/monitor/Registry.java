package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.client.MonitorCatalog;
import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.service.CallBudget;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class Registry {
    public record Project(String name, String category, String description, String project,
                          String environment, String origin, Long projectId) {}
    public record EndpointInput(String path, String kind) {}
    public record Settings(String state, boolean automatic) {}
    public record ProjectInfo(String name, String project) {}
    public record Schedule(int minutes, Boolean enable) {
        public Schedule { enable = Boolean.TRUE.equals(enable); }
        public Schedule(int minutes) { this(minutes, false); }
    }
    public record Entry(long id, Project project, String state, boolean automatic, Instant blocked,
                        List<Endpoint> endpoints) {}
    public record Endpoint(long id, String path, String kind, boolean verified, int minutes,
                           Instant due, Observations.Summary latest, String observationType,
                           int used, String lastFailure, Instant failedAt, Instant failureSince, boolean awaitingAutomatic, Instant automaticFailureSince,
                           boolean latencyCheckPending, Long recheckedFromMs,
                           boolean failureCheckPending, String recheckedFromFailure, Instant failureRecheckAt,
                           Long event) {}
    public record Dashboard(boolean paused, int originLimit, List<MonitorCatalog.Route> routes, List<Entry> services, List<Observations.Summary> changes, List<String> sourceProbes,
                            Map<String,String> sourceFaults, List<ProbeWatch.Status> watches) {}
    private final ProbeWatch watch;
    private final Incidents incidents;
    private final JdbcTemplate db;
    private final MonitorCatalog catalog;
    private final TargetCatalog secrets;
    private final CallBudget budget;

    public Registry(JdbcTemplate db, MonitorCatalog catalog, TargetCatalog secrets, CallBudget budget, ProbeWatch watch,
                    Incidents incidents) {
        this.incidents = incidents;
        this.watch = watch;
        this.budget = budget;
        this.db = db;
        this.catalog = catalog;
        this.secrets = secrets;
    }

    private void validate(String text, int max) {
        if (text == null || text.length()>max || secrets.containsCredential(text)
                || text.matches("(?is).*(?:[a-z0-9_-]{32,}|[\\p{Cc}<>@]|://|(?:secret|passwd|signature|credential) *[:=]).*"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"공개 가능한 설명만 입력하세요.");
    }

    // Registration is metadata only. Even a valid origin cannot authorize a request.
    private boolean validOrigin(Project p) {
        if (p.origin==null || p.environment==null || p.origin.length()>260
                || secrets.containsCredential(p.origin)) return false;
        if (p.environment.matches("Local|Mock")) {
            if (!p.origin.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{3,4}")) return false;
            int port = java.net.URI.create(p.origin).getPort();
            return port>=1024 && port<=65535;
        }
        if (!p.environment.matches("Preview|Production")
                || !p.origin.matches("https://[a-z0-9.-]+[.][a-z]{2,63}")) return false;
        var uri = java.net.URI.create(p.origin);
        return uri.getHost()!=null && !p.origin.endsWith(".localhost") && !p.origin.endsWith(".local")
                && !p.origin.endsWith(".internal");
    }

    public void pause(Boolean paused) {
        if (paused==null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        db.update("update monitor_control set paused=?",paused);
    }

    private void validateProject(String name, String project) {
        validate(name,60);
        if (name.isBlank() || project == null || project.length()>200
                || !project.matches("(?:https://github[.]com/[A-Za-z0-9_-]{1,39}/[A-Za-z0-9_.-]{1,80})?")
                || secrets.containsCredential(project))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"프로젝트명과 GitHub 저장소 주소를 확인하세요.");
    }

    // Serialize project changes with removal, including concurrent address registration.
    private void lockProject(long id) {
        if (db.queryForList("select id from monitor_project where id=? for update",id).isEmpty()
                || !Boolean.TRUE.equals(db.queryForObject("""
                    select exists(select 1 from monitored_service where project_id=? and state<>'DELETED')
                    """,Boolean.class,id)))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
    }

    @Transactional
    public void remove(long id) {
        lockProject(id);
        db.update("update monitored_service set state='DELETED',automatic=false where project_id=?",id);
        db.update("""
                update monitored_endpoint set minutes=0,due=null
                where service_id in (select id from monitored_service where project_id=?)
                """,id);
    }

    @Transactional
    public void edit(long id, ProjectInfo input) {
        validateProject(input.name,input.project);
        lockProject(id);
        if (db.update("update monitor_project set name=?,repository=? where id=?",
                input.name.strip(),input.project,id)==0) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        db.update("update monitored_service set name=?,project=? where project_id=?",input.name.strip(),input.project,id);
    }

    @Transactional
    public long register(Project p) {
        validateProject(p.name,p.project);
        validate(p.category,32);
        validate(p.description,240);
        if (p.category.isBlank() || !validOrigin(p)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        long projectId = p.projectId==null ? db.queryForObject(
                "insert into monitor_project(name,repository) values(?,?) returning id",
                Long.class,p.name.strip(),p.project) : p.projectId;
        if (p.projectId!=null) lockProject(projectId);
        if (p.projectId!=null && !Boolean.TRUE.equals(db.queryForObject(
                "select exists(select from monitor_project where id=? and name=? and repository=?)",
                Boolean.class,projectId,p.name.strip(),p.project)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"프로젝트 정보를 확인하세요.");
        return db.queryForObject("""
                insert into monitored_service(name,category,description,project,environment,origin,project_id)
                values(?,?,?,?,?,?,?) returning id
                """,Long.class,p.name.strip(),p.category.strip(),p.description,p.project,p.environment,p.origin,projectId);
    }

    private Map<String,Object> lock(long id) {
        return db.queryForList("select * from monitored_service where id=? and state<>'DELETED' for update",id)
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    @Transactional
    public long add(long id, EndpointInput input) {
        var s = lock(id);
        catalog.require((String)s.get("environment"),(String)s.get("origin"),input.path,input.kind);
        // Re-registering the same address must not replenish today's path budget.
        return db.queryForObject("""
                insert into monitored_endpoint(service_id,path,kind,spent_on,spent)
                select ?,?,?,(now() at time zone 'Asia/Seoul')::date,coalesce(max(e.spent),0)
                from monitored_endpoint e join monitored_service s on s.id=e.service_id
                where s.state='DELETED' and s.environment=? and s.origin=? and e.path=?
                    and e.spent_on=(now() at time zone 'Asia/Seoul')::date
                returning id
                """,Long.class,id,input.path,input.kind,s.get("environment"),s.get("origin"),input.path);
    }

    @Transactional
    public void settings(long id, Settings input) {
        var service=lock(id);
        if (input.state == null || !input.state.matches("ACTIVE|PAUSED|ARCHIVED"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        boolean enable = input.automatic && input.state.equals("ACTIVE");
        if (enable) {
            var enabled = db.queryForList("select path,kind from monitored_endpoint where service_id=? and verified and minutes>0",id);
            if (enabled.isEmpty() || enabled.stream().anyMatch(e -> !catalog.require((String)service.get("environment"),
                    (String)service.get("origin"),(String)e.get("path"),(String)e.get("kind")).automatic()))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"수동 성공과 자동 관측 승인이 필요합니다.");
        }
        db.update("update monitored_service set state=?,automatic=? where id=?",input.state,enable,id);
        if (enable && !(boolean)service.get("automatic")) db.update("""
                update monitored_endpoint set due=clock_timestamp()+(60+15*mod(id,12))*interval '1 second'
                where service_id=? and minutes>0
                """,id);
        if (!enable) db.update("update monitored_endpoint set due=null where service_id=?",id);
    }

    @Transactional
    public void schedule(long id, Schedule schedule) {
        int m = schedule.minutes;
        if ((m!=0 && (m<5 || m>1440)) || (schedule.enable && m==0)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var row = db.queryForList("""
                select * from monitored_endpoint e join monitored_service s on e.service_id=s.id
                where e.id=? and s.state<>'DELETED' for update of s,e
                """,id).stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (m>0 && (!(boolean)row.get("verified") || !catalog.require((String)row.get("environment"),
                (String)row.get("origin"),(String)row.get("path"),(String)row.get("kind")).automatic()))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"수동 성공과 자동 관측 승인이 필요합니다.");
        // A single switch must never restart other schedules suspended at the origin.
        if (schedule.enable && !(boolean)row.get("automatic")) {
            if (!"ACTIVE".equals(row.get("state")) || Boolean.TRUE.equals(db.queryForObject("""
                    select exists(select from monitored_endpoint where service_id=? and id<>? and minutes>0)
                    """,Boolean.class,row.get("service_id"),id)))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"기본 설정에서 주소의 관측 상태와 중지된 주기를 확인하세요.");
            db.update("update monitored_endpoint set minutes=? where id=?",m,id);
            settings((long)row.get("service_id"),new Settings("ACTIVE",true));
            return;
        }
        db.update("""
                update monitored_endpoint set minutes=?, due=case when ? then
                clock_timestamp()+nullif(?,0)*interval '1 minute' end
                where id=?
                """,m,row.get("automatic"),m,id);
        if (m==0) db.update("""
                update monitored_service set automatic=false where id=? and not exists
                (select 1 from monitored_endpoint where service_id=? and minutes>0)
                """,row.get("service_id"),row.get("service_id"));
    }

    private static Instant instant(Timestamp v) { return v == null ? null : v.toInstant(); }

    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Dashboard dashboard() { return dashboard(false); }

    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Dashboard dashboard(boolean includeDeleted) {
        Map<Long,List<Endpoint>> endpoints = new HashMap<>();
        // The menu app sends one alert for the paths that share an event. The path that
        // failed first may have recovered hours ago.
        var events = incidents.events(Instant.now().minus(1,ChronoUnit.DAYS));
        db.query("""
                select o.*, e.id as eid,e.service_id as sid,e.path,e.kind as ekind,e.verified,e.minutes,
                  e.observation_type as etype, greatest(e.due,b.blocked_until) as planned,
                  e.due, case when e.spent_on=(now() at time zone 'Asia/Seoul')::date then e.spent else 0 end as used,
                  case when s.automatic and e.minutes>0 and o.run_state='COMPLETED' and not o.automatic and o.failure is null then (
                    select prev.failure is not null from observation prev
                    where prev.endpoint_id=e.id and prev.run_state='COMPLETED' and prev.automatic
                      and prev.failure is distinct from 'BODY_TOO_LARGE'
                    order by prev.id desc limit 1
                  ) end as awaiting_automatic,
                  case when o.automatic and o.failure is not null and o.failure <> 'BODY_TOO_LARGE' then (
                    select first.requested_at from observation first
                    where first.endpoint_id=e.id and first.automatic and first.failure <> 'BODY_TOO_LARGE'
                      and first.id > coalesce((select prev.id from observation prev
                         where prev.endpoint_id=e.id and prev.run_state='COMPLETED' and prev.automatic and prev.failure is null
                         order by prev.id desc limit 1),0)
                    order by first.id limit 1
                  ) end as automatic_failure_since,
                  f.failure as last_failure,f.requested_at as failed_at,
                  (select opened_run from incident where endpoint_id=e.id and closed_at is null) as open_run,
                  s.environment as route_environment, s.origin as route_origin,
                  (now() at time zone 'Asia/Seoul')::date as today,
                  case when b.budget_date=(now() at time zone 'Asia/Seoul')::date then b.used else 0 end as origin_used,
                  (%s) and (b.blocked_until is null or b.blocked_until<=now()) as recheck_candidate,
                  %s=1 as first_failure, %s as recheck_at,
                  case when %s then prev.duration_ms end as rechecked_from_ms,
                  case when o.automatic and o.run_state='COMPLETED' then (
                    select case when x.next_due=o.next_due and x.failure in ('NETWORK_ERROR','TIMEOUT') then x.failure end
                    from observation x where x.endpoint_id=e.id and x.automatic and x.id<o.id
                    order by x.id desc limit 1
                  ) end as rechecked_from_failure,
                  case when o.failure is not null and o.failure <> 'BODY_TOO_LARGE' then (
                    select first.requested_at from observation first
                    where first.endpoint_id=e.id and first.run_state='COMPLETED' and first.id > coalesce((
                      select prev.id from observation prev where prev.endpoint_id=e.id
                        and prev.run_state='COMPLETED' and (prev.failure is null or prev.failure='BODY_TOO_LARGE')
                      order by prev.id desc limit 1
                    ),0)
                    order by first.id limit 1
                  ) end as failure_since
                from monitored_endpoint e join monitored_service s on s.id=e.service_id
                left join provider_budget b on b.provider='ops:'||s.origin
                left join lateral (select * from monitor_history where endpoint_id=e.id order by id desc limit 1) o on true
                left join observation prev on prev.id=o.previous_id
                left join lateral (select failure,requested_at from observation where endpoint_id=e.id
                    and failure is not null order by id desc limit 1) f on true
                where ? or s.state<>'DELETED' order by e.id
                """.formatted(Observer.CANDIDATE, Observer.FAILURES, Observer.RECHECK_AT, Observer.CONFIRMED), rs -> {
            boolean pending = false;
            if (rs.getBoolean("recheck_candidate")) {
                String env=rs.getString("route_environment"), origin=rs.getString("route_origin"),
                        path=rs.getString("path"), kind=rs.getString("ekind");
                var route = catalog.routes().stream().filter(r -> r.automatic() && !MonitorCatalog.sourceProbe(r)
                        && r.environment().equals(env) && r.origin().equals(origin)
                        && r.kind().equals(kind) && r.path().equals(path)).findFirst();
                pending = route.isPresent() && Observer.hasRoom(db,rs.getLong("eid"),route.get(),
                        rs.getDate("today").toLocalDate(),budget.originLimit()-rs.getInt("origin_used"),1);
            }
            boolean failed = rs.getString("failure")!=null;
            var event = events.get(rs.getLong("open_run"));
            // The menu app holds its alert while the first recheck is pending. Later
            // rechecks only report their time, so a real outage is announced promptly.
            endpoints.computeIfAbsent(rs.getLong("sid"), k -> new ArrayList<>()).add(new Endpoint(
                    rs.getLong("eid"),rs.getString("path"),rs.getString("ekind"),rs.getBoolean("verified"),
                    rs.getInt("minutes"),rs.getTimestamp("due")==null ? null : instant(rs.getTimestamp("planned")),
                    rs.getObject("id")==null ? null : Observations.summary(rs,0),rs.getString("etype"),
                    rs.getInt("used"),rs.getString("last_failure"),instant(rs.getTimestamp("failed_at")),
                    instant(rs.getTimestamp("failure_since")),rs.getBoolean("awaiting_automatic"),
                    instant(rs.getTimestamp("automatic_failure_since")),pending && !failed,
                    rs.getObject("rechecked_from_ms",Long.class),pending && failed && rs.getBoolean("first_failure"),
                    rs.getString("rechecked_from_failure"),
                    pending && failed ? instant(rs.getTimestamp("recheck_at")) : null,
                    event==null ? null : event.run()));
        },includeDeleted);
        var services = db.query("""
                select s.*,p.name as project_name,b.blocked_until from monitored_service s
                join monitor_project p on p.id=s.project_id left join provider_budget b
                on b.provider='ops:'||s.origin where ? or s.state<>'DELETED' order by s.id
                """,(rs,i) -> new Entry(rs.getLong("id"),new Project(rs.getString("project_name"),rs.getString("category"),
                rs.getString("description"),rs.getString("project"),rs.getString("environment"),rs.getString("origin"),rs.getLong("project_id")),
                rs.getString("state"),rs.getBoolean("automatic"),instant(rs.getTimestamp("blocked_until")),
                endpoints.getOrDefault(rs.getLong("id"),List.of())),includeDeleted);
        var changes = db.query("""
                select h.* from monitor_history h join monitored_service s on s.id=h.service_id
                where s.state<>'DELETED' and (h.changed or h.scope_changed) order by h.id desc limit 5
                """,
                Observations::summary);
        var sources = catalog.routes().stream().filter(catalog::canRecheck).map(MonitorCatalog.Route::origin).toList();
        var faults = new HashMap<String,String>();
        for (var route : catalog.routes()) if (route.environment().equals("Local"))
            watch.fault(route.origin()).ifPresent(reason -> faults.put(route.origin(),reason));
        return new Dashboard(db.queryForObject("select paused from monitor_control",Boolean.class),budget.originLimit(),catalog.routes(),services,changes,
                sources,faults,watch.statuses());
    }
}
