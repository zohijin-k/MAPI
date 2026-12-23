package io.github.zohijink.mapi.service;

import java.time.*;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CallBudget {
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private final JdbcTemplate db;
    private final int limit;
    @Value("${mapi.monitor.origin-limit:${mapi.daily-limit:100}}")
    private int originLimit;

    public CallBudget(JdbcTemplate db, @Value("${mapi.daily-limit:100}") int limit) {
        if (limit < 1 || limit > 10000) throw new IllegalArgumentException("Invalid daily limit");
        this.db = db;
        this.limit = limit;
    }

    public int originLimit() { return originLimit; }

    public record Ticket(String provider, UUID owner, int used, int limit, LocalDate date) {}

    // Only this short transaction holds a row lock. Never wait for HTTP while holding it.
    @Transactional
    public Ticket reserve(String provider, String publicQuery, Ticket retry) {
        boolean monitoring = provider.startsWith("ops:");
        int limit = monitoring ? originLimit : this.limit;
        if (limit < 1 || limit > 10000) throw new IllegalArgumentException("Invalid daily limit");
        db.update("""
                insert into provider_budget(provider, budget_date)
                values (?, (clock_timestamp() at time zone 'Asia/Seoul')::date)
                on conflict do nothing
                """, provider);
        var row = db.queryForMap("select * from provider_budget where provider=? for update", provider);
        Instant now = db.queryForObject("select clock_timestamp()", java.sql.Timestamp.class).toInstant();
        var today = now.atZone(KST).toLocalDate();
        var until = (java.sql.Timestamp) row.get("blocked_until");
        var lease = (java.sql.Timestamp) row.get("lease_until");
        var finished = (java.sql.Timestamp) row.get("finished_at");
        int used = today.equals(((java.sql.Date) row.get("budget_date")).toLocalDate())
                ? (int) row.get("used") : 0;
        if (until != null && until.toInstant().isAfter(now)) {
            throw limited(until.toInstant());
        }
        if (used >= limit) throw limited(today.plusDays(1).atStartOfDay(KST).toInstant());
        boolean active = lease != null && lease.toInstant().isAfter(now);
        if (retry == null) {
            if (active) throw new ResponseStatusException(HttpStatus.CONFLICT, "기관 요청을 처리 중입니다.");
            if (publicQuery.equals(row.get("last_request")) && finished != null
                    && finished.toInstant().plusSeconds(2).isAfter(now)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "같은 요청은 2초 뒤에 다시 시도하세요.");
            }
        } else if (!active || !retry.owner().equals(row.get("owner"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "호출 예약이 만료되었습니다.");
        }
        var owner = retry == null ? UUID.randomUUID() : retry.owner();
        db.update("""
                update provider_budget set used=?, budget_date=?, owner=?, lease_until=?, last_request=?
                where provider=?
                """, used + 1, today, owner, java.sql.Timestamp.from(now.plusSeconds(monitoring ? 180 : 60)), publicQuery, provider);
        return new Ticket(provider, owner, used + 1, limit, today);
    }

    private ResponseStatusException limited(Instant until) {
        return new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                "호출 제한 중입니다. " + until.atZone(KST).toLocalDateTime().withNano(0) + " KST 이후에 시도하세요.");
    }

    public Instant finish(Ticket ticket, long delay, boolean daily) {
        var now = db.queryForObject("select clock_timestamp()", java.sql.Timestamp.class).toInstant();
        Instant until = now.plusSeconds(delay);
        var midnight = ticket.date().plusDays(1).atStartOfDay(KST).toInstant();
        if (daily && midnight.isAfter(until)) until = midnight;
        int released = db.update("""
                update provider_budget set owner=null, lease_until=null, finished_at=clock_timestamp(),
                    blocked_until=? where provider=? and owner=?
                    and (provider not like 'ops:%' or lease_until>clock_timestamp())
                """, java.sql.Timestamp.from(until), ticket.provider(), ticket.owner());
        if (released!=1 && ticket.provider().startsWith("ops:"))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "호출 예약이 만료되었습니다.");
        return until.isAfter(now) ? until : null;
    }
}
