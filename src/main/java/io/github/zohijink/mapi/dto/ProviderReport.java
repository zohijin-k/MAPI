package io.github.zohijink.mapi.dto;

import io.github.zohijink.mapi.analysis.ProviderAnalyzer.Page;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public record ProviderReport(String provider, Map<String, String> parameters, String code, Page page,
                             List<Attempt> attempts, int used, int limit, Instant blockedUntil) {
    public record Attempt(Integer status, String failure, long durationMs) {}
}
