package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.client.ExternalApiClient;
import java.time.Instant;
import java.util.Set;
import tools.jackson.databind.json.JsonMapper;

// Restrict the receipt to known, non-sensitive fields. No raw upstream data is stored.
record SourceResult(boolean refreshed, String reason, Instant checkedAt) {
    private static final int FRESH_SECONDS = 65 * 60;
    private static final JsonMapper JSON = new JsonMapper();
    private static final Set<String> REASONS = Set.of("OK", "CONFIG", "NETWORK", "FORMAT",
            "HTTP", "AUTH", "LIMIT", "STALE", "UNKNOWN");

    // Match the companion's one-hour interval and five-minute freshness allowance.
    // Missing or malformed timestamps are not permission to contact a provider.
    static boolean staleFailure(ExternalApiClient.Result result) {
        if (result.failure() != null || !Integer.valueOf(200).equals(result.status())
                || result.headers().containsKey("Retry-After")) return false;
        try {
            var body = JSON.readTree(result.bytes());
            if (!"down".equals(body.path("status").asString())) return false;
            Instant checked = Instant.parse(body.path("checkedAt").asString());
            return checked.isAfter(Instant.EPOCH) && checked.isBefore(result.start().minusSeconds(FRESH_SECONDS));
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    // Keep failed verification responses for diagnosis. Only accept a green
    // health response when it also carries a fresh timestamp.
    static boolean usableVerification(ExternalApiClient.Result result) {
        if (result.failure() != null || !Integer.valueOf(200).equals(result.status())) return true;
        try {
            var body = JSON.readTree(result.bytes());
            if ("down".equals(body.path("status").asString())) return true;
            if (!"ok".equals(body.path("status").asString())) return false;
            Instant checked = Instant.parse(body.path("checkedAt").asString());
            return checked.isAfter(result.start().minusSeconds(FRESH_SECONDS)) &&
                    !checked.isAfter(result.start().plusSeconds(5));
        } catch (RuntimeException invalid) {
            return false;
        }
    }

    static SourceResult read(ExternalApiClient.Result result) {
        if (result.failure() != null || !Integer.valueOf(200).equals(result.status()))
            throw new IllegalArgumentException();
        var body = JSON.readTree(result.bytes());
        var flag = body.path("refreshed");
        var reason = body.path("reason");
        if (!flag.isBoolean() || !reason.isString() || !REASONS.contains(reason.asString())
                || !body.path("checkedAt").isString())
            throw new IllegalArgumentException();
        return new SourceResult(flag.asBoolean(), reason.asString(), Instant.parse(body.path("checkedAt").asString()));
    }
}
