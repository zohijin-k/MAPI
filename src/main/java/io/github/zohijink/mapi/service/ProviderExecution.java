package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.analysis.ProviderAnalyzer;
import io.github.zohijink.mapi.client.ExternalApiClient;
import io.github.zohijink.mapi.client.Provider;
import io.github.zohijink.mapi.dto.*;
import io.github.zohijink.mapi.entity.ApiExecution;
import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProviderExecution {
    private static final Set<Integer> TRANSIENT = Set.of(502, 503, 504);
    private final CallBudget budget;
    private final ExternalApiClient client;
    private final ProviderAnalyzer analyzer;

    public ProviderExecution(CallBudget budget, ExternalApiClient client, ProviderAnalyzer analyzer) {
        this.budget = budget;
        this.client = client;
        this.analyzer = analyzer;
    }

    public record Received(ApiExecution row, byte[] bytes) {}

    public Received run(ApiResponse api, Provider provider, URI target, Parameters parameters) {
        var plan = provider.plan(target, parameters, Instant.now());
        String query = plan.url().getRawQuery();
        var ticket = budget.reserve(provider.id, query, null);
        long delay = 0;
        boolean daily = false;
        Instant blocked;
        var attempts = new ArrayList<ProviderReport.Attempt>();
        long begin = System.nanoTime();
        Instant start = null;
        ExternalApiClient.Result result;
        ProviderAnalyzer.Analysis analysis;
        String failure;
        try {
            while (true) {
                result = client.get(provider, plan);
                if (start == null) start = result.start();
                var status = result.status();
                var retryAfter = result.headers().get("Retry-After");
                if (Integer.valueOf(429).equals(status) || retryAfter != null) {
                    delay = retryAfter == null ? 60 : Math.max(1, Long.parseLong(retryAfter));
                }
                analysis = result.failure() == null ? analyzer.inspect(provider, result.bytes())
                        : new ProviderAnalyzer.Analysis(null, "INCOMPLETE", null, null, null);
                daily = "22".equals(analysis.code());
                if ("23".equals(analysis.code())) delay = Math.max(delay, 1);
                failure = result.failure();
                if (failure == null) failure = status < 200 || status >= 300 ? "HTTP_ERROR" : analysis.failure();
                attempts.add(new ProviderReport.Attempt(status, failure, result.durationMs()));
                if (attempts.size() >= 2 || result.failure() != null || !TRANSIENT.contains(status)
                        || retryAfter != null || "API_ERROR".equals(analysis.failure())
                        || ticket.used() >= ticket.limit()) break;
                try {
                    Thread.sleep(250);
                    ticket = budget.reserve(provider.id, query, ticket);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (ResponseStatusException unavailable) {
                    break;
                }
            }
        } finally {
            blocked = budget.finish(ticket, delay, daily || ticket.used() >= ticket.limit());
        }
        var report = new ProviderReport(provider.label, plan.parameters(), analysis.code(), analysis.page(),
                List.copyOf(attempts), ticket.used(), ticket.limit(), blocked);
        var observation = new Observation(Map.of("Accept", plan.accept()), result.headers(),
                result.bytes().length, result.failure() == null, analysis.shape(), analysis.format(),
                api.name(), api.target(), plan.url().toASCIIString(), report);
        return new Received(new ApiExecution(api.id(), api.method(), start, result.response(),
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begin), result.status(), failure, observation), result.bytes());
    }
}
