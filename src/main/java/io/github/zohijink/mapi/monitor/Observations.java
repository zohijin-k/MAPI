package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer.Shape;
import io.github.zohijink.mapi.analysis.ResponseComparison;
import io.github.zohijink.mapi.service.CallBudget;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class Observations {
    private final JdbcTemplate db;
    private final JsonMapper json = new JsonMapper();

    private final Incidents incidents;

    public Observations(JdbcTemplate db, Incidents incidents) {
        this.db = db;
        this.incidents = incidents;
    }

    public record Summary(long id, long endpoint, Instant at, boolean automatic, Integer status,
                          String failure, long ms, int bytes, boolean complete, int attempts, Integer firstStatus,
                          Long previous, Boolean changed, boolean scopeChanged, Instant nextDue,
                          long projectId, String environment, String observationType, String kind,
                          String runState, Instant reservedAt, Instant leaseUntil, Instant lastConfirmedAt,
                          boolean asleep) {}
    public record Detail(Summary run, Shape shape) {}
    public record Comparison(Detail before, Detail after, ResponseComparison.Difference diff) {}

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp time = rs.getTimestamp(column);
        return time == null ? null : time.toInstant();
    }

    static Summary summary(ResultSet rs, int i) throws SQLException {
        return new Summary(rs.getLong("id"), rs.getLong("endpoint_id"), rs.getTimestamp("requested_at").toInstant(),
                rs.getBoolean("automatic"), rs.getObject("status", Integer.class), rs.getString("failure"),
                rs.getLong("duration_ms"), rs.getInt("bytes_read"), rs.getBoolean("complete"), rs.getInt("attempts"),
                rs.getObject("first_status", Integer.class), rs.getObject("previous_id", Long.class),
                rs.getObject("changed", Boolean.class), rs.getBoolean("scope_changed"),
                rs.getTimestamp("next_due")==null ? null : rs.getTimestamp("next_due").toInstant(),
                rs.getLong("project_id"),rs.getString("environment"),rs.getString("observation_type"),rs.getString("kind"),
                rs.getString("run_state"),instant(rs,"reserved_at"),instant(rs,"lease_until"),instant(rs,"last_confirmed_at"),
                rs.getBoolean("asleep"));
    }

    private Detail detail(ResultSet rs, int i) throws SQLException {
        String data = rs.getString("shape");
        return new Detail(summary(rs,i), data == null ? null : json.readValue(data, Shape.class));
    }

    public Detail get(long id) {
        return db.query("select * from monitor_history where id=?", this::detail, id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    public Comparison compare(long id, long other) {
        var a = get(id);
        var b = get(other);
        if ("UNKNOWN".equals(a.run.runState) || "UNKNOWN".equals(b.run.runState) || id == other || a.run.endpoint != b.run.endpoint)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var diff = (a.run.failure == null) == (b.run.failure == null)
                ? ResponseComparison.compareShapes(a.shape,b.shape)
                : new ResponseComparison.Difference("UNAVAILABLE", List.of());
        return new Comparison(a,b,diff);
    }

    public record Page(List<Summary> items, long total) {}

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Page list(Long project, String environment, String type, String kind, Long service, Long endpoint, String result, Instant from, Instant until,
                              boolean ascending, int page, int size, Long maxId, boolean withTotal) {
        if (page < 0 || page > 100000 || size < 1 || size > 30 || (maxId != null && maxId < 0))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var sql = new StringBuilder(" from monitor_history o where true");
        var params = new ArrayList<Object>();
        if (maxId != null) { sql.append(" and o.id<=?"); params.add(maxId); }
        if (project != null) { sql.append(" and project_id=?"); params.add(project); }
        if (environment != null) { sql.append(" and environment=?"); params.add(environment); }
        if (type != null) { sql.append(" and observation_type=?"); params.add(type); }
        if (kind != null) { sql.append(" and kind=?"); params.add(kind); }
        if (service != null) { sql.append(" and service_id=?"); params.add(service); }
        if (endpoint != null) { sql.append(" and endpoint_id=?"); params.add(endpoint); }
        if (from != null) { sql.append(" and requested_at>=?"); params.add(Timestamp.from(from)); }
        if (until != null) { sql.append(" and requested_at<?"); params.add(Timestamp.from(until)); }
        sql.append(switch (result) {
            case "success" -> " and run_state='COMPLETED' and failure is null";
            case "unknown" -> " and run_state='UNKNOWN'";
            case "failure" -> " and failure is not null";
            case "change" -> " and (changed or scope_changed)";
            case "all" -> "";
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        });
        long total = withTotal ? db.queryForObject("select count(*)" + sql, Long.class, params.toArray()) : 0;
        sql.append(ascending ? " order by requested_at,o.id" : " order by requested_at desc,o.id desc");
        // Preserve the lookahead row for callers using the original array response.
        params.add(withTotal ? size : size + 1);
        params.add(page * size);
        return new Page(db.query("select o.*" + sql + " limit ? offset ?", Observations::summary, params.toArray()), total);
    }

    // Invoked inside the same transaction as the two budget charges and next due time.
    long reserve(long endpoint, boolean automatic, CallBudget.Ticket ticket) {
        return db.queryForObject("""
                insert into observation(endpoint_id,requested_at,reserved_at,automatic,duration_ms,bytes_read,
                    complete,attempts,scope_changed,next_due,run_state,lease_owner,lease_until)
                select e.id,statement_timestamp(),statement_timestamp(),?,0,0,false,1,false,e.due,
                    'RUNNING',b.owner,b.lease_until
                from monitored_endpoint e, provider_budget b
                where e.id=? and b.provider=? and b.owner=? returning id
                """, Long.class, automatic,endpoint,ticket.provider(),ticket.owner());
    }

    void retry(long run, CallBudget.Ticket ticket, Integer firstStatus) {
        requireOwnership(db.update("""
                update observation o set attempts=2,first_status=?,lease_until=b.lease_until
                from provider_budget b where o.id=? and o.run_state='RUNNING' and o.attempts=1
                  and o.lease_until>clock_timestamp() and o.lease_owner=b.owner
                  and b.provider=? and b.owner=?
                """,firstStatus,run,ticket.provider(),ticket.owner()));
    }

    public void expire() {
        db.update("""
                with lost as (
                    update observation set run_state='UNKNOWN'
                    where run_state='RUNNING' and lease_until<=statement_timestamp()
                    returning endpoint_id,automatic
                )
                update incident set interrupted=true where closed_at is null
                  and endpoint_id in (select endpoint_id from lost where automatic)
                """);
    }

    private void requireOwnership(int count) {
        if (count!=1) throw new ResponseStatusException(HttpStatus.CONFLICT,"점검 실행 권한이 만료되었습니다.");
    }

    long complete(long run, CallBudget.Ticket ticket, long endpoint, Instant started, Integer status,
                  String failure, long ms, int bytes, boolean complete, Integer firstStatus,
                  Instant nextDue, Shape shape) {
        var previous = db.query("""
                select * from monitor_history where endpoint_id=? and run_state='COMPLETED'
                  and (failure is null)=? order by id desc limit 1
                """, this::detail, endpoint, failure == null).stream().findFirst().orElse(null);
        Shape before = previous == null ? null : previous.shape;
        var diff = ResponseComparison.compareShapes(before,shape);
        Boolean changed = !diff.changes().isEmpty() ? Boolean.TRUE :
                "COMPLETE".equals(diff.coverage()) ? Boolean.FALSE : null;
        boolean scope = previous != null && (before == null ? shape != null :
                shape == null || before.truncated()!=shape.truncated());
        requireOwnership(db.update("""
                update observation set run_state='COMPLETED',requested_at=?,status=?,failure=?,duration_ms=?,
                    bytes_read=?,complete=?,shape=?::jsonb,first_status=?,previous_id=?,changed=?,scope_changed=?,next_due=?
                where id=? and endpoint_id=? and run_state='RUNNING' and lease_owner=? and lease_until>clock_timestamp()
                """,Timestamp.from(started),status,failure,ms,bytes,complete,
                shape == null ? null : json.writeValueAsString(shape),firstStatus,
                previous == null ? null : previous.run.id,changed,scope,nextDue==null ? null : Timestamp.from(nextDue),
                run,endpoint,ticket.owner()));
        incidents.record(run);
        return run;
    }
}
