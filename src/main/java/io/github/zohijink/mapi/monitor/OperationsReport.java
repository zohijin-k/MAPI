package io.github.zohijink.mapi.monitor;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class OperationsReport {
    /** One likely cause. Name, kind and failure belong to the path that failed first. */
    public record Incident(long id, String name, String kind, String failure, Instant start, Instant end, boolean interrupted,
                           List<String> names, int paths) {}
    public record Action(long id, String name, int firstStatus, Instant at, String result) {}
    public record Report(Instant since, Instant until, int checks, int unknown, int passed, int partial, int incidents,
                         int asleep, int recovered, Long meanRecoverySeconds, List<Incident> recent, List<Action> actions) {}

    private final JdbcTemplate db;
    private final Incidents ledger;

    public OperationsReport(JdbcTemplate db, Incidents ledger) {
        this.db = db;
        this.ledger = ledger;
    }

    // Include one prior definitive outcome per path. A failure continuing across
    // the window boundary isn't a new incident. Manual checks never close one.
    private static final String HISTORY = """
            with period as (
                select id,endpoint_id,requested_at,run_state,failure,complete,attempts,first_status
                from observation where automatic and run_state<>'RUNNING' and requested_at between ? and ?
            ), paths as (
                select distinct endpoint_id from period
            )
            select o.*, p.name, e.kind, prior.failure is not null as continuing,
              exists (select from incident i where i.opened_run=o.id and i.cause='HOST_SLEEP') as slept
            from paths t
            join monitored_endpoint e on e.id=t.endpoint_id
            join monitored_service s on s.id=e.service_id and s.state<>'DELETED'
            join monitor_project p on p.id=s.project_id
            left join lateral (
                select failure from observation
                where endpoint_id=t.endpoint_id and automatic and requested_at<?
                  and (failure is distinct from 'BODY_TOO_LARGE' and (complete or failure is not null))
                order by requested_at desc,id desc limit 1
            ) prior on true
            join period o on o.endpoint_id=t.endpoint_id
            order by o.endpoint_id,o.requested_at,o.id
            """;

    @GetMapping("/api/monitor/report")
    public Report report(@RequestParam(defaultValue="1") int days) {
        if (days!=1 && days!=7) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Instant until=Instant.now(), since=until.minus(Duration.ofDays(days));
        var totals = new Totals();
        db.query(HISTORY, (RowCallbackHandler) totals::append, Timestamp.from(since),
                Timestamp.from(until), Timestamp.from(since));
        return totals.finish(since,until,ledger.events(since));
    }

    private record Failure(long id, long endpoint, String name, String kind, String failure, Instant start, Instant end,
                           boolean interrupted) {}

    private static final class Totals {
        int checks, unknown, passed, partial, asleep;
        boolean interrupted;
        long endpoint=-1;
        boolean continuing;
        Failure open;
        final List<Failure> failures=new ArrayList<>();
        final List<Action> actions=new ArrayList<>();

        void append(java.sql.ResultSet row) throws java.sql.SQLException {
            if (endpoint!=row.getLong("endpoint_id")) {
                endpoint=row.getLong("endpoint_id");
                continuing=row.getBoolean("continuing");
                open=null;
                interrupted=false;
            }
            if ("UNKNOWN".equals(row.getString("run_state"))) {
                unknown++;
                if (open!=null) interrupted=true;
                return;
            }
            checks++;
            String failure=row.getString("failure");
            Instant at=row.getTimestamp("requested_at").toInstant();
            long id=row.getLong("id");
            boolean incomplete="BODY_TOO_LARGE".equals(failure) || (failure==null && !row.getBoolean("complete"));
            if (row.getInt("attempts")==2) {
                actions.add(new Action(id,row.getString("name"),row.getInt("first_status"),at,
                        incomplete ? "PARTIAL" : failure==null ? "OK" : "FAILED"));
            }
            if (incomplete) {
                partial++;
            } else if (failure==null) {
                passed++;
                continuing=false;
                if (open!=null) {
                    failures.set(failures.size()-1,new Failure(open.id,endpoint,open.name,open.kind,open.failure,open.start,at,interrupted));
                    interrupted=false;
                    open=null;
                }
            } else if (!continuing && open==null && row.getBoolean("slept")) {
                // Skip the rest of this failure too, as for one that began before the period.
                asleep++;
                continuing=true;
            } else if (!continuing && open==null) {
                open=new Failure(id,endpoint,row.getString("name"),row.getString("kind"),failure,at,null,false);
                failures.add(open);
            }
        }

        Report finish(Instant since, Instant until, Map<Long,Incidents.First> events) {
            var groups=new TreeMap<Long,List<Failure>>();
            for (var one : failures) {
                var first=events.get(one.id);
                // It joined an incident that began before the period.
                if (first!=null && first.at().isBefore(since)) continue;
                groups.computeIfAbsent(first==null ? one.id : first.run(),k -> new ArrayList<>()).add(one);
            }
            var incidents=groups.values().stream().map(Totals::incident).toList();
            var recovered=incidents.stream().filter(i -> i.end!=null).toList();
            var mean=recovered.stream().filter(i -> !i.interrupted)
                    .mapToLong(i -> Duration.between(i.start,i.end).toSeconds()).average();
            return new Report(since,until,checks,unknown,passed,partial,incidents.size(),asleep,recovered.size(),
                    mean.isEmpty() ? null : Math.round(mean.getAsDouble()),
                    incidents.stream().sorted(Comparator.comparing(Incident::start).reversed()).limit(10).toList(),
                    actions.stream().sorted(Comparator.comparing(Action::at).reversed()).limit(20).toList());
        }

        // It lasts from the first failure until every path has recovered.
        private static Incident incident(List<Failure> group) {
            group.sort(Comparator.comparing(Failure::start).thenComparing(Failure::id));
            var first=group.getFirst();
            boolean open=group.stream().anyMatch(f -> f.end==null);
            return new Incident(first.id,first.name,first.kind,first.failure,first.start,
                    open ? null : group.stream().map(Failure::end).max(Comparator.naturalOrder()).get(),
                    group.stream().anyMatch(Failure::interrupted),group.stream().map(Failure::name).distinct().toList(),
                    (int)group.stream().map(Failure::endpoint).distinct().count());
        }
    }
}
