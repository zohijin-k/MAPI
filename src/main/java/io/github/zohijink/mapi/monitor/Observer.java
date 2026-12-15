package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.MonitorCatalog;
import io.github.zohijink.mapi.service.CallBudget;
import java.util.*;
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

    public Observer(JdbcTemplate db, TransactionTemplate tx, CallBudget budget, MonitorCatalog catalog,
                    ResponseAnalyzer analyzer, Observations history) {
        this.db=db;
        this.tx=tx;
        this.budget=budget;
        this.catalog=catalog;
        this.analyzer=analyzer;
        this.history=history;
    }

    private record Plan(MonitorCatalog.Route route, CallBudget.Ticket ticket) {}

    private Plan reserve(long id, boolean auto) {
        var r = db.queryForList("""
                select s.*,e.path,e.kind,e.verified,e.minutes,e.due<=clock_timestamp() as ready
                from monitored_service s join monitored_endpoint e on e.service_id=s.id
                where e.id=? for update of s,e
                """,id).stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        var route = catalog.require((String)r.get("environment"),(String)r.get("origin"),
                (String)r.get("path"),(String)r.get("kind"));
        if (!"ACTIVE".equals(r.get("state")) || (auto && (!route.automatic() || !(boolean)r.get("automatic")
                || !(boolean)r.get("verified") || (int)r.get("minutes")==0 || !Boolean.TRUE.equals(r.get("ready")))))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"현재 관측을 실행할 수 없습니다.");
        var ticket = budget.reserve("ops:"+route.origin(), route.path(), null);
        // A restart skips missed ticks. Advance the due date only with a committed reservation.
        db.update("""
                update monitored_endpoint set due=clock_timestamp()+minutes*interval '1 minute'
                where id=? and minutes>0
                """,id);
        return new Plan(route,ticket);
    }

    public long check(long id, boolean auto) {
        if (!slots.tryAcquire()) throw new ResponseStatusException(HttpStatus.CONFLICT,"동시 관측 한도에 도달했습니다.");
        try {
            Plan plan = tx.execute(status -> reserve(id,auto));
            return execute(id, auto, plan);
        } finally {
            slots.release();
        }
    }

    private CallBudget.Ticket retry(long id, Plan plan) {
        var active = db.queryForList("""
                select e.id from monitored_endpoint e join monitored_service s on s.id=e.service_id
                where e.id=? and s.state='ACTIVE' and s.automatic and e.minutes>0 and e.verified
                for update of s,e
                """, id);
        if (active.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT);
        return budget.reserve(plan.ticket.provider(),plan.route.path(),plan.ticket);
    }

    private long execute(long id, boolean auto, Plan plan) {
        var route = plan.route;
        var ticket = plan.ticket;
        long begin = System.nanoTime();
        var first = catalog.read(route);
        var result = first;
        if (auto && first.failure()==null && Set.of(502,503,504).contains(first.status())
                && !first.headers().containsKey("Retry-After") && ticket.used()<ticket.limit()) {
            try {
                Thread.sleep(300);
                ticket = tx.execute(status -> retry(id, plan));
                result = catalog.read(route);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            } catch (ResponseStatusException expired) {
                // Keep the first response if the reservation cannot be extended.
            }
        }
        String retry = result.headers().get("Retry-After");
        long delay = retry!=null ? Math.max(1,Long.parseLong(retry)) : Objects.equals(result.status(),429) ? 60 : 0;
        budget.finish(ticket,delay,ticket.used()>=ticket.limit());
        String failure = result.failure();
        boolean web = route.kind().equals("WEB");
        var inspection = failure==null && !web ? analyzer.inspectPublic(result.bytes()) :
                new ResponseAnalyzer.Inspection(null,false);
        if (failure==null) {
            if (result.status()<200 || result.status()>=300) failure="HTTP_ERROR";
            else if (web && (!"text/html".equalsIgnoreCase(result.headers().get("Content-Type"))
                    || result.bytes().length==0)) failure="INVALID_HTML";
            else if (!web && inspection.shape()==null) failure="INVALID_JSON";
            else if (route.kind().equals("HEALTH") && !inspection.healthy()) failure="UNHEALTHY";
        }
        var row = new Observations.Summary(0,id,first.start(),auto,result.status(),failure,
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-begin), result.bytes().length,result.failure()==null,
                result==first ? 1 : 2, first.status(),null,null,false);
        return tx.execute(status -> {
            if (!auto && row.failure()==null)
                db.update("update monitored_endpoint set verified=true where id=?",id);
            return history.store(row,inspection.shape());
        });
    }

    @Scheduled(fixedDelayString="${mapi.monitor.tick:15000}", initialDelayString="${mapi.monitor.tick:15000}")
    public void tick() {
        var ids = db.queryForList("""
                select e.id from monitored_endpoint e join monitored_service s on e.service_id=s.id
                left join provider_budget b on b.provider='ops:'||s.origin
                where s.automatic and s.state='ACTIVE' and e.verified and e.minutes>0 and e.due<=clock_timestamp()
                  and (b.blocked_until is null or b.blocked_until<=clock_timestamp())
                  and (b.lease_until is null or b.lease_until<=clock_timestamp())
                order by e.due,e.id
                """,Long.class);
        for (long id : ids) {
            try { check(id,true); }
            catch (ResponseStatusException ignored) { /* changed policy, busy, or paused */ }
        }
    }
}
