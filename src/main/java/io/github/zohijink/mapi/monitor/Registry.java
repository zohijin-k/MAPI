package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.client.MonitorCatalog;
import io.github.zohijink.mapi.client.TargetCatalog;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class Registry {
    public record Project(String name, String category, String description, String project,
                          String environment, String origin) {}
    public record EndpointInput(String path, String kind) {}
    public record Settings(String state, boolean automatic) {}
    public record Schedule(int minutes) {}
    public record Entry(long id, Project project, String state, boolean automatic, Instant blocked,
                        List<Endpoint> endpoints) {}
    public record Endpoint(long id, String path, String kind, boolean verified, int minutes,
                           Instant due, Observations.Summary latest) {}
    public record Dashboard(List<MonitorCatalog.Route> routes, List<Entry> services, List<Observations.Summary> changes) {}
    private final JdbcTemplate db;
    private final MonitorCatalog catalog;
    private final TargetCatalog secrets;

    public Registry(JdbcTemplate db, MonitorCatalog catalog, TargetCatalog secrets) {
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

    long register(Project p) {
        validate(p.name,60);
        validate(p.category,32);
        validate(p.description,240);
        if (p.name.isBlank() || p.category.isBlank() || p.project == null || p.project.length()>200
                || !p.project.matches("(?:https://github[.]com/[A-Za-z0-9_-]{1,39}/[A-Za-z0-9_.-]{1,80})?")
                || secrets.containsCredential(p.project)
                || !validOrigin(p))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return db.queryForObject("""
                insert into monitored_service(name,category,description,project,environment,origin)
                values(?,?,?,?,?,?) returning id
                """,Long.class,p.name.strip(),p.category.strip(),p.description,p.project,p.environment,p.origin);
    }

    private Map<String,Object> lock(long id) {
        return db.queryForList("select * from monitored_service where id=? for update",id)
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    @Transactional
    public long add(long id, EndpointInput input) {
        var s = lock(id);
        catalog.require((String)s.get("environment"),(String)s.get("origin"),input.path,input.kind);
        return db.queryForObject("insert into monitored_endpoint(service_id,path,kind) values(?,?,?) returning id",
                Long.class,id,input.path,input.kind);
    }

    @Transactional
    public void settings(long id, Settings input) {
        lock(id);
        if (input.state == null || !input.state.matches("ACTIVE|PAUSED|ARCHIVED"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        boolean enable = input.automatic && input.state.equals("ACTIVE");
        if (enable && db.queryForObject("select count(*) from monitored_endpoint where service_id=? and verified and minutes>0",
                Integer.class,id)==0) throw new ResponseStatusException(HttpStatus.CONFLICT,"먼저 수동 확인 후 주기를 선택하세요.");
        db.update("update monitored_service set state=?,automatic=? where id=?",input.state,enable,id);
        if (enable) db.update("""
                update monitored_endpoint set due=clock_timestamp()+minutes*interval '1 minute'
                where service_id=? and minutes>0
                """,id);
    }

    @Transactional
    public void schedule(long id, Schedule schedule) {
        int m = schedule.minutes;
        if (m!=0 && (m<5 || m>1440)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var row = db.queryForList("""
                select * from monitored_endpoint e join monitored_service s on e.service_id=s.id
                where e.id=? for update of s,e
                """,id).stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (m>0 && (!(boolean)row.get("verified") || !catalog.require((String)row.get("environment"),
                (String)row.get("origin"),(String)row.get("path"),(String)row.get("kind")).automatic()))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"수동 성공과 자동 관측 승인이 필요합니다.");
        db.update("""
                update monitored_endpoint set minutes=?, due=clock_timestamp()+nullif(?,0)*interval '1 minute'
                where id=?
                """,m,m,id);
        if (m==0) db.update("""
                update monitored_service set automatic=false where id=? and not exists
                (select 1 from monitored_endpoint where service_id=? and minutes>0)
                """,row.get("service_id"),row.get("service_id"));
    }

    private static Instant instant(Timestamp v) { return v == null ? null : v.toInstant(); }

    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Dashboard dashboard() {
        Map<Long,List<Endpoint>> endpoints = new HashMap<>();
        db.query("""
                select o.*, e.id as eid,e.service_id,e.path,e.kind,e.verified,e.minutes,e.due
                from monitored_endpoint e left join lateral
                (select * from observation where endpoint_id=e.id order by id desc limit 1) o on true order by e.id
                """, rs -> {
            endpoints.computeIfAbsent(rs.getLong("service_id"), k -> new ArrayList<>()).add(new Endpoint(
                    rs.getLong("eid"),rs.getString("path"),rs.getString("kind"),rs.getBoolean("verified"),
                    rs.getInt("minutes"),instant(rs.getTimestamp("due")),
                    rs.getObject("id")==null ? null : Observations.summary(rs,0)));
        });
        var services = db.query("""
                select s.*,b.blocked_until from monitored_service s left join provider_budget b
                on b.provider='ops:'||s.origin order by s.id
                """,(rs,i) -> new Entry(rs.getLong("id"),new Project(rs.getString("name"),rs.getString("category"),
                rs.getString("description"),rs.getString("project"),rs.getString("environment"),rs.getString("origin")),
                rs.getString("state"),rs.getBoolean("automatic"),instant(rs.getTimestamp("blocked_until")),
                endpoints.getOrDefault(rs.getLong("id"),List.of())));
        var changes = db.query("select * from observation where changed or scope_changed order by id desc limit 5",
                Observations::summary);
        return new Dashboard(catalog.routes(),services,changes);
    }
}
