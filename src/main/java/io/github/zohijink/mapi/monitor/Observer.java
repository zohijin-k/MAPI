package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.MonitorCatalog;
import io.github.zohijink.mapi.service.CallBudget;
import io.github.zohijink.mapi.client.ExternalApiClient;
import java.util.*;
import java.time.*;
import java.sql.Timestamp;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
@EnableScheduling
public class Observer {
    private final Semaphore slots = new Semaphore(3);
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final CallBudget budget;
    private final MonitorCatalog catalog;
    private final ResponseAnalyzer analyzer;
    private final Observations history;
    private final SleepWatch sleep;
    private final ProbeWatch probes;

    public Observer(JdbcTemplate db, TransactionTemplate tx, CallBudget budget, MonitorCatalog catalog,
                    ResponseAnalyzer analyzer, Observations history, SleepWatch sleep,
                    ProbeWatch probes) {
        this.db=db;
        this.tx=tx;
        this.budget=budget;
        this.catalog=catalog;
        this.analyzer=analyzer;
        this.history=history;
        this.sleep=sleep;
        this.probes=probes;
    }

    private record Plan(MonitorCatalog.Route route, CallBudget.Ticket ticket, long run) {}

    private void requireRunning() {
        if (Boolean.TRUE.equals(db.queryForObject("select paused from monitor_control for share",Boolean.class)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"전체 자동 관측이 일시중지되었습니다.");
    }

    // Reserve both budgets in one transaction. A refusal rolls back both counters.
    private CallBudget.Ticket charge(long id, MonitorCatalog.Route route, CallBudget.Ticket retry) {
        var ticket = budget.reserve("ops:"+route.origin(),route.path(),retry);
        int charged = db.update("""
                update monitored_endpoint set spent_on=?, spent=case when spent_on=? then spent+1 else 1 end
                where id=? and (spent_on is distinct from ? or spent<?)
                """,ticket.date(),ticket.date(),id,ticket.date(),route.dailyLimit());
        if (charged==0) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"경로의 오늘 호출 예산을 소진했습니다.");
        return ticket;
    }

    public record TestRoute(long id, String name, MonitorCatalog.Route route) {}

    // Only verified non-web routes already approved for unattended reads can be reused.
    public Map<String,TestRoute> testTargets() {
        var targets = new LinkedHashMap<String,TestRoute>();
        var routes = catalog.routes();
        db.query("""
                select e.id,p.name,s.environment,s.origin,e.path,e.kind from monitored_endpoint e
                join monitored_service s on s.id=e.service_id join monitor_project p on p.id=s.project_id
                where s.state='ACTIVE' and e.verified and e.kind in ('JSON','HEALTH','API_JSON') order by e.id
                """, rs -> {
            var env=rs.getString("environment");
            var origin=rs.getString("origin");
            var path=rs.getString("path");
            var kind=rs.getString("kind");
            for (var r: routes) {
                if (r.automatic() && r.environment().equals(env) && r.origin().equals(origin)
                        && r.path().equals(path) && r.kind().equals(kind)) {
                    long id=rs.getLong("id");
                    targets.put("monitor-"+id,new TestRoute(id,rs.getString("name"),r));
                }
            }
        });
        return targets;
    }

    // Share reservations and cooldowns, but leave verification, schedule and history untouched.
    public ExternalApiClient.Result test(TestRoute target) {
        if (!slots.tryAcquire()) throw new ResponseStatusException(HttpStatus.CONFLICT,"동시 호출 한도에 도달했습니다.");
        try {
            var plan=tx.execute(status -> reserve(target.id,false,target.route));
            long delay=0;
            try {
                var result=catalog.read(plan.route);
                delay=cooldown(result);
                return result;
            } finally {
                budget.finish(plan.ticket,delay,plan.ticket.used()>=plan.ticket.limit());
            }
        } finally {
            slots.release();
        }
    }

    private static long cooldown(ExternalApiClient.Result result) {
        String retry=result.headers().get("Retry-After");
        return retry!=null ? Math.max(1,Long.parseLong(retry)) : Objects.equals(result.status(),429) ? 60 : 0;
    }

    private Plan reserve(long id, boolean auto, MonitorCatalog.Route test) {
        return reserve(id, auto, test, null, null);
    }

    private Plan reserve(long id, boolean auto, MonitorCatalog.Route test, Long expectedFailure, Long diagnosis) {
        var r = db.queryForList("""
                select s.*,e.observation_type,e.path,e.kind,e.verified,e.minutes,e.due<=clock_timestamp() as ready
                from monitored_service s join monitored_endpoint e on e.service_id=s.id
                where e.id=? for update of s,e
                """,id).stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        var route = catalog.require((String)r.get("environment"),(String)r.get("origin"),
                (String)r.get("path"),(String)r.get("kind"));
        if (!"ACTIVE".equals(r.get("state")) || (auto && (!route.automatic() || !(boolean)r.get("automatic")
                || !(boolean)r.get("verified") || (int)r.get("minutes")==0
                || (diagnosis==null && !Boolean.TRUE.equals(r.get("ready"))))))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"현재 관측을 실행할 수 없습니다.");
        if (test!=null && (!test.equals(route) || !route.automatic() || route.kind().equals("WEB")
                || !(boolean)r.get("verified"))) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if (expectedFailure != null) {
            if (!catalog.canRecheck(route) || !(boolean)r.get("verified"))
                throw new ResponseStatusException(HttpStatus.FORBIDDEN);
            requireRunning();
            // Re-read the latest observation under the endpoint lock, before charging.
            var latest = db.queryForList("""
                    select id, failure from observation where endpoint_id=? order by id desc limit 1
                    """, id);
            if (latest.isEmpty() || !expectedFailure.equals(latest.getFirst().get("id"))
                    || !"UNHEALTHY".equals(latest.getFirst().get("failure")))
                throw new ResponseStatusException(HttpStatus.CONFLICT, "최신 상태가 바뀌었습니다. 다시 확인하세요.");
        }
        if (diagnosis != null) {
            // Never replay an obsolete dashboard action, a gap or a manual-only path.
            requireRunning();
            if (!(boolean)r.get("automatic") || !(boolean)r.get("verified") || (int)r.get("minutes")==0
                    || !route.automatic() || Boolean.TRUE.equals(r.get("ready"))
                    || !Boolean.TRUE.equals(db.queryForObject("""
                    select coalesce((
                      select id=? and run_state='COMPLETED'
                        and requested_at>clock_timestamp()-? * interval '2 minutes'
                        and ((failure is null and complete and duration_ms>?)
                          or failure in ('NETWORK_ERROR','TIMEOUT')
                          or (failure='HTTP_ERROR' and status in (502,503,504)))
                      from observation where endpoint_id=? order by id desc limit 1
                    ),false)
                    """, Boolean.class,diagnosis,r.get("minutes"),
                    Set.of("WEB","JSON").contains(route.kind()) ? 500 : 1000,id)))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"점검 대상이 바뀌었거나 자동 관측이 예정되어 있습니다.");
        }
        if (auto && diagnosis==null) requireRunning();
        if (auto && diagnosis!=null && (MonitorCatalog.sourceProbe(route) ||
                !Boolean.TRUE.equals(db.queryForObject("select exists (" + RECHECK + " and e.id=? and o.id=?)",
                        Boolean.class,id,diagnosis))))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"자동 재확인 조건이 바뀌었습니다.");
        var ticket = charge(id,route,null);
        if (auto && diagnosis!=null && !hasRoom(db,id,route,ticket.date(),ticket.limit()-ticket.used(),0))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"정기 관측 한도를 남겨 둡니다.");
        // A restart skips missed ticks. Advance the due date only with a committed reservation.
        if (test==null && expectedFailure==null && diagnosis==null) db.update("""
                update monitored_endpoint set due=clock_timestamp()+minutes*interval '1 minute'
                where id=? and minutes>0 and ?
                """,id,r.get("automatic"));
        return new Plan(route,ticket,test==null ? history.reserve(id,auto,ticket) : 0);
    }

    // Keep the dashboard and the scheduler on the same per-kind latency targets.
    static final String LATENCY_TARGET = """
            case when e.kind in ('WEB','JSON') then 500
                 when e.kind in ('HEALTH','API_JSON') then 1000 end
            """;

    // Regular reservations always advance due. A confirmation keeps it and links
    // to the slow success via previous_id, even across restarts or two schedulers.
    static final String CONFIRMED = """
            o.automatic and o.run_state='COMPLETED' and o.failure is null and o.complete
              and prev.automatic and prev.run_state='COMPLETED' and prev.complete
              and prev.endpoint_id=e.id and prev.next_due=o.next_due
              and prev.duration_ms>%s
            """.formatted(LATENCY_TARGET);
    // Automatic runs of the open incident up to the latest one: 1 after the failure
    // that opened it. Rechecks keep next_due, so they stay within one schedule.
    static final String FAILURES = """
            (select count(*) from incident i join observation x on x.endpoint_id=i.endpoint_id
               and x.automatic and x.id between i.opened_run and o.id
             where i.endpoint_id=e.id and i.closed_at is null)""";
    // Wait longer after each failed read: one short sleep must not spend every recheck.
    // The array has one entry per recheck; past its end the time is null.
    static final String RECHECK_AT = """
            (o.requested_at+o.duration_ms*interval '1 millisecond'
              +(array[30,120,300])[%s]*interval '1 second')
            """.formatted(FAILURES);
    // Extra reads per schedule: one for a slow success, up to three for the scheduled
    // run that opened an incident. An earlier automatic run with the same next_due
    // means that the schedule already spent its extra read.
    static final String CANDIDATE = """
            s.state='ACTIVE' and s.automatic and e.verified and e.minutes>0
              and e.due>now()+interval '1 minute' and e.due=o.next_due
              and o.run_state='COMPLETED' and o.automatic and o.attempts=1
              and ((o.failure is null and o.complete and o.status between 200 and 299 and o.duration_ms>%s)
                or (o.failure in ('NETWORK_ERROR','TIMEOUT')
                  and %s is not null))
              and o.requested_at>now()-e.minutes*interval '1 minute'
              and not (select paused from monitor_control)
              and exists (select from observation a where a.next_due=o.next_due
                and a.id=case when o.failure is null then o.id else (select i.opened_run from incident i
                  where i.endpoint_id=e.id and i.closed_at is null) end
                and (select x.next_due from observation x where x.endpoint_id=e.id and x.automatic
                  and x.id<a.id order by x.id desc limit 1) is distinct from a.next_due)
            """.formatted(LATENCY_TARGET, RECHECK_AT);
    // Re-evaluate this query under the endpoint lock before charging either budget.
    private static final String RECHECK = """
            select e.id, o.id as observation_id from monitored_endpoint e
            join monitored_service s on s.id=e.service_id
            join lateral (select * from observation where endpoint_id=e.id order by id desc limit 1) o on true
            left join observation prev on prev.id=o.previous_id
            left join provider_budget b on b.provider='ops:'||s.origin
            where (b.blocked_until is null or b.blocked_until<=now())
              and (b.lease_until is null or b.lease_until<=now())
              and o.requested_at<=now()-interval '10 seconds'
              and (o.failure is null or %s<=now()) and
            """.formatted(RECHECK_AT) + CANDIDATE;

    // Preview on the dashboard with one proposed charge. Repeat under the
    // reservation locks after charging, rolling both budgets back on refusal.
    static boolean hasRoom(JdbcTemplate db, long id, MonitorCatalog.Route route, LocalDate date,
                           int remainingAtOrigin, int proposed) {
        var midnight = date.plusDays(1).atStartOfDay(ZoneId.of("Asia/Seoul")).toInstant();
        return Boolean.TRUE.equals(db.queryForObject("""
                with needed as (
                  select e.id, case when e.spent_on=? then e.spent else 0 end as spent,
                     greatest(1,ceil(extract(epoch from
                     (?::timestamptz - greatest(e.due,now())))/60/e.minutes)) as calls
                  from monitored_endpoint e join monitored_service s on s.id=e.service_id
                  where s.origin=? and s.state='ACTIVE' and s.automatic and e.verified and e.minutes>0
                )
                select sum(calls)<=? and bool_and(id<>? or spent+calls<=?) from needed
                """,Boolean.class,date,Timestamp.from(midnight),route.origin(),remainingAtOrigin-proposed,
                id,route.dailyLimit()-proposed));
    }

    public record Recheck(long observation, boolean refreshed, String reason, Instant checkedAt, String failure) {}

    public Recheck recheckSource(long id, long expectedFailure) {
        if (!slots.tryAcquire()) throw new ResponseStatusException(HttpStatus.CONFLICT,"다른 점검이 진행 중입니다.");
        try {
            var plan = tx.execute(status -> reserve(id, false, null, expectedFailure, null));
            // Only the companion controls the external hourly budget. Never pass
            // provider responses to the browser or interpret a wake-up as recovery.
            SourceResult receipt;
            try {
                receipt = SourceResult.read(catalog.recheck(plan.route));
            } catch (RuntimeException rejected) {
                tx.executeWithoutResult(status -> budget.finish(plan.ticket, 0,
                        plan.ticket.used() >= plan.ticket.limit()));
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "점검기 갱신을 확인하지 못했습니다. 관측 기록을 확인하세요.");
            }
            // Observe the regular GET independently. Preserve the automatic due time.
            long saved = execute(id, false, false, plan);
            return new Recheck(saved, receipt.refreshed(), receipt.reason(), receipt.checkedAt(),
                    history.get(saved).run().failure());
        } finally {
            slots.release();
        }
    }

    public long check(long id, boolean auto) {
        return check(id,auto,null);
    }

    public long diagnose(long id, long observation) {
        return check(id,false,observation);
    }

    private long check(long id, boolean auto, Long diagnosis) {
        if (!slots.tryAcquire()) throw new ResponseStatusException(HttpStatus.CONFLICT,"동시 관측 한도에 도달했습니다.");
        try {
            Plan plan = tx.execute(status -> reserve(id,auto,null,null,diagnosis));
            return execute(id, auto, auto && diagnosis==null, plan);
        } finally {
            slots.release();
        }
    }

    private CallBudget.Ticket retry(long id, Plan plan, Integer firstStatus) {
        var active = db.queryForList("""
                select e.id from monitored_endpoint e join monitored_service s on s.id=e.service_id
                where e.id=? and s.state='ACTIVE' and s.automatic and e.minutes>0 and e.verified
                for update of s,e
                """, id);
        if (active.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT);
        requireRunning();
        var ticket = charge(id,plan.route,plan.ticket);
        history.retry(plan.run,ticket,firstStatus);
        return ticket;
    }

    private long execute(long id, boolean auto, boolean allowRetry, Plan plan) {
        var route = plan.route;
        var ticket = plan.ticket;
        long begin = System.nanoTime();
        var first = catalog.read(route);
        var result = first;
        if (allowRetry && ticket.used() < ticket.limit() && catalog.canAutoRecheck(route)
                && SourceResult.staleFailure(first)) {
            // Reserve one retry under the existing lease. The companion owns its
            // hourly upstream limit. A receipt alone can never turn a lamp green.
            try {
                ticket = tx.execute(status -> retry(id, plan, first.status()));
                SourceResult.read(catalog.recheck(route));
                var verification = catalog.read(route);
                if (SourceResult.usableVerification(verification)) result = verification;
            } catch (ResponseStatusException | IllegalArgumentException | java.time.DateTimeException
                    | tools.jackson.core.JacksonException unavailable) {
                // Keep the initial failure if paused, out of budget or the receipt was invalid.
            }
        } else if (allowRetry && first.failure()==null && Set.of(502,503,504).contains(first.status())
                && !first.headers().containsKey("Retry-After") && ticket.used()<ticket.limit()) {
            try {
                Thread.sleep(300);
                ticket = tx.execute(status -> retry(id, plan, first.status()));
                result = catalog.read(route);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            } catch (ResponseStatusException expired) {
                // Keep the first response if the reservation cannot be extended.
            }
        }
        long delay = cooldown(result);
        var finalTicket = ticket;
        String failure = result.failure();
        boolean web = route.kind().equals("WEB");
        var inspection = failure==null && !web ? analyzer.inspectPublic(result.bytes()) :
                new ResponseAnalyzer.Inspection(null,false);
        // For deployment access a non-empty HTML sample is sufficient, even on a large page.
        if (web && "BODY_TOO_LARGE".equals(failure)) failure=null;
        if (failure==null) {
            if (result.status()<200 || result.status()>=300) failure="HTTP_ERROR";
            else if (web && (!"text/html".equalsIgnoreCase(result.headers().get("Content-Type"))
                    || result.bytes().length==0)) failure="INVALID_HTML";
            else if (!web && inspection.shape()==null) failure="INVALID_JSON";
            else if (route.kind().equals("HEALTH") && !inspection.healthy()) failure="UNHEALTHY";
        }
        var last = result;
        String cause = failure;
        long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-begin);
        return tx.execute(status -> {
            var schedule = db.queryForMap("""
                    select e.spent, e.due, s.automatic, e.minutes from monitored_endpoint e
                    join monitored_service s on e.service_id=s.id where e.id=? for update of s,e
                    """, id);
            var blocked = budget.finish(finalTicket,delay,finalTicket.used()>=finalTicket.limit());
            if ((int)schedule.get("spent")>=route.dailyLimit()) {
                var midnight = finalTicket.date().plusDays(1).atStartOfDay(ZoneId.of("Asia/Seoul")).toInstant();
                if (blocked==null || midnight.isAfter(blocked)) blocked=midnight;
            }
            Instant next = null;
            if ((boolean)schedule.get("automatic") && (int)schedule.get("minutes")>0 && route.automatic()) {
                next=((Timestamp)schedule.get("due")).toInstant();
                if (blocked!=null && blocked.isAfter(next)) {
                    next=blocked;
                    db.update("update monitored_endpoint set due=? where id=?",Timestamp.from(next),id);
                }
                if (Boolean.TRUE.equals(db.queryForObject("select paused from monitor_control",Boolean.class))) next=null;
            }
            if (!auto && cause==null)
                db.update("update monitored_endpoint set verified=true where id=?",id);
            return history.complete(plan.run,finalTicket,id,first.start(),last.status(),cause,ms,
                    last.bytes().length,last.failure()==null,first.status(),next,inspection.shape());
        });
    }

    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void reconcile() {
        history.expire();
    }

    @Scheduled(fixedDelayString="${mapi.monitor.tick:15000}", initialDelayString="${mapi.monitor.tick:15000}")
    public void tick() {
        history.expire();
        // This tick may be the first thing to run after waking.
        sleep.catchUp();
        var due = db.queryForList("""
                select e.id,s.origin,s.environment='Local' and e.kind='HEALTH'
                    and s.origin ~ '^http://127[.]0[.]0[.]1:1870[1-4]$' as probe,
                    exists (select from host_sleep where ended>clock_timestamp()-interval '1 minute') as waking
                  from monitored_endpoint e join monitored_service s on e.service_id=s.id
                left join provider_budget b on b.provider='ops:'||s.origin
                where not (select paused from monitor_control) and s.automatic and s.state='ACTIVE' and e.verified and e.minutes>0 and e.due<=clock_timestamp()
                  and (b.blocked_until is null or b.blocked_until<=clock_timestamp())
                  and (b.lease_until is null or b.lease_until<=clock_timestamp())
                order by e.due,e.id
                """);
        // A source probe answers with its saved result. If that went out of date during the
        // sleep, give the probe a minute to ask again. The Mac often wakes for less than
        // that, so a result that is still good must not wait.
        boolean waking = !due.isEmpty() && (boolean)due.getFirst().get("waking");
        if (waking && due.stream().anyMatch(row -> (boolean)row.get("probe"))) probes.refresh();
        // Space out overdue targets, including after a restart. A sleeping Mac wakes for less
        // than a minute at a time, so one check per tick would leave most of them overdue.
        int left = waking ? 3 : 1;
        var called = new HashSet<Object>();
        for (var row : due) {
            var origin = (String)row.get("origin");
            if (called.contains(origin) || waking && (boolean)row.get("probe") && !probes.settled(origin)) continue;
            try {
                long run = check((long)row.get("id"),true);
                called.add(origin);
                // After a failure, wait for the next tick: the network may not be back yet.
                if (--left==0 || history.get(run).run().failure()!=null) break;
            } catch (ResponseStatusException ignored) { /* changed policy, busy, or paused */ }
        }
        // A busy queue must not starve confirmations. Give the regular queue
        // priority, then allow at most one extra read in this tick.
        for (var row : db.queryForList(RECHECK + " order by o.failure is null,o.requested_at,e.id")) {
            try {
                check((long)row.get("id"),true,(Long)row.get("observation_id"));
                return;
            } catch (ResponseStatusException ignored) { /* defer to the regular schedule */ }
        }
    }
}
