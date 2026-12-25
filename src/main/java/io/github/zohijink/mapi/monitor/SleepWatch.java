package io.github.zohijink.mapi.monitor;

import jakarta.annotation.PreDestroy;
import java.sql.Timestamp;
import java.time.*;
import java.util.concurrent.*;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A container is not told that the Mac is going to sleep. It only stops, so a
 * heartbeat that arrives late marks the period in which nothing could run.
 */
@Component
public class SleepWatch {
    private static final Duration BEAT = Duration.ofSeconds(5), LATE = Duration.ofSeconds(15);
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final Incidents incidents;
    // Not the shared scheduler: a slow check there would look like a sleep.
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon().name("sleep-watch").factory());
    private Instant last, began, ended;

    public SleepWatch(JdbcTemplate db, TransactionTemplate tx, Incidents incidents) {
        this.db=db;
        this.tx=tx;
        this.incidents=incidents;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        timer.scheduleWithFixedDelay(this::catchUp,0,BEAT.toMillis(),TimeUnit.MILLISECONDS);
    }

    /** The menu app reads right after waking. Notice the sleep first, or it alerts. */
    public void catchUp() {
        // Keep the last beat after a database error, so the next one retries.
        try { beat(Instant.now()); } catch (RuntimeException unavailable) { }
    }

    @PreDestroy
    void stop() { timer.shutdownNow(); }

    public synchronized void beat(Instant now) {
        if (last!=null && !now.isBefore(last.plus(LATE))) {
            var from=last;
            db.update("insert into host_sleep(began,ended) values(?,?) on conflict do nothing",
                    Timestamp.from(from),Timestamp.from(now));
            began=from;
            ended=now;
        }
        // A check interrupted by the sleep may be saved a little after waking.
        if (ended!=null && now.isBefore(ended.plusSeconds(60)))
            tx.executeWithoutResult(status -> incidents.classify(Timestamp.from(began.minusSeconds(60))));
        last=now;
    }
}
