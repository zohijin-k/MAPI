package io.github.zohijink.mapi.monitor;

import io.github.zohijink.mapi.client.ExternalApiClient;
import java.time.Instant;
import java.util.Set;
import tools.jackson.databind.json.JsonMapper;

// Restrict the receipt to known, non-sensitive fields. No raw upstream data is stored.
record SourceResult(boolean refreshed, String reason, Instant checkedAt) {
    private static final JsonMapper JSON = new JsonMapper();
    private static final Set<String> REASONS = Set.of("OK", "CONFIG", "NETWORK", "FORMAT",
            "HTTP", "AUTH", "LIMIT", "STALE", "UNKNOWN");

    static SourceResult read(ExternalApiClient.Result result) {
        if (result.failure() != null || !Integer.valueOf(200).equals(result.status()))
            throw new IllegalArgumentException();
        var body = JSON.readTree(result.bytes());
        var flag = body.path("refreshed");
        var reason = body.path("reason");
        if (!flag.isBoolean() || !reason.isString() || !REASONS.contains(reason.asString()))
            throw new IllegalArgumentException();
        return new SourceResult(flag.asBoolean(), reason.asString(), Instant.parse(body.path("checkedAt").asString()));
    }
}
