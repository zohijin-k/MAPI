package io.github.zohijink.mapi.client;

import jakarta.annotation.PreDestroy;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.apache.hc.client5.http.classic.methods.HttpGet;
import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.apache.hc.client5.http.classic.methods.HttpUriRequestBase;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.ManagedHttpClientConnectionFactory;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.http.ClassicHttpResponse;
import org.apache.hc.core5.http.config.Http1Config;
import org.apache.hc.core5.util.Timeout;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class ExternalApiClient {
    public static final Map<String, String> REQUEST_HEADERS = Map.of("Accept", "application/json");
    private static final int MAX_BYTES = 65536;
    private final CloseableHttpClient http;
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    private final int timeoutMs;
    private final TargetCatalog targets;

    public record Result(Instant start, Instant response, long durationMs, Integer status,
                         Map<String, String> headers, byte[] bytes, String failure) {}

    @org.springframework.beans.factory.annotation.Autowired
    public ExternalApiClient(TargetCatalog targets, @Value("${mapi.timeout-ms:3000}") int timeoutMs) {
        this(targets, timeoutMs, targets.resolver(), 10000);
    }

    ExternalApiClient(TargetCatalog targets, int timeoutMs, org.apache.hc.client5.http.DnsResolver resolver) {
        this(targets, timeoutMs, resolver, 75000);
    }

    private ExternalApiClient(TargetCatalog targets, int timeoutMs,
                              org.apache.hc.client5.http.DnsResolver resolver, int maxTimeoutMs) {
        if (timeoutMs < 100 || timeoutMs > maxTimeoutMs) throw new IllegalArgumentException("Invalid timeout");
        this.timeoutMs = timeoutMs;
        this.targets = targets;
        Timeout timeout = Timeout.ofMilliseconds(timeoutMs);
        var limits = Http1Config.custom().setMaxHeaderCount(64).setMaxLineLength(4096).build();
        var pool = PoolingHttpClientConnectionManagerBuilder.create()
                .setDnsResolver(resolver)
                .setConnectionFactory(ManagedHttpClientConnectionFactory.builder().http1Config(limits).build())
                .setDefaultConnectionConfig(ConnectionConfig.custom()
                        .setConnectTimeout(timeout).setSocketTimeout(timeout).build()).build();
        http = HttpClients.custom().setConnectionManager(pool)
                .setDefaultRequestConfig(RequestConfig.custom().setConnectionRequestTimeout(timeout)
                        .setResponseTimeout(timeout).build())
                .disableRedirectHandling().disableAutomaticRetries().disableCookieManagement()
                .disableContentCompression().disableAuthCaching().build();
    }

    public Result get(URI target) {
        if (!targets.permitsRegularGet(target)) throw new IllegalStateException("Unapproved target");
        return send(target, REQUEST_HEADERS.get("Accept"));
    }

    public Result get(Provider provider, Provider.Plan plan) {
        URI base = targets.lookup(provider.id);
        if (base == null || !plan.url().toASCIIString().startsWith(base + "?")) {
            throw new IllegalStateException("Unapproved provider");
        }
        URI wire = targets.isDemo() ? plan.url()
                : provider.authenticate(plan, System.getenv("MAPI_SERVICE_KEY"));
        return send(wire, plan.accept());
    }

    Result send(URI target, String accept) {
        return sendRequest(new HttpGet(target), accept);
    }

    // No URL, headers or body come from the browser. This method is package-private
    // and only called for the four explicitly enabled loopback companions.
    // Optional companion contract and mock tests: docs/API_SPEC.md, 로컬 기관 점검기 연결.
    // A receipt only confirms the refresh attempt. Observer reads /api/health separately.
    Result recheckLocal(int port) {
        if (port < 18701 || port > 18704) throw new IllegalArgumentException();
        var request = new HttpPost("http://127.0.0.1:" + port + "/internal/recheck");
        request.setHeader("X-Local-Recheck", "1");
        return sendRequest(request, "application/json");
    }

    private Result sendRequest(HttpUriRequestBase request, String accept) {
        request.setHeader("Accept", accept);
        var body = new ByteArrayOutputStream();
        Instant start = now();
        long begin = System.nanoTime();
        Instant responseTime = null;
        Integer status = null;
        Map<String, String> headers = Map.of();
        String failure = null;
        // Socket inactivity timeouts alone would allow a slow, unending stream.
        var deadline = timer.schedule(request::cancel, timeoutMs, TimeUnit.MILLISECONDS);
        try (var response = http.executeOpen(null, request, null)) {
            if (response.getCode() < 100 || response.getCode() > 599) {
                failure = "NETWORK_ERROR";
                request.cancel();
                throw new java.net.ProtocolException("Invalid HTTP status");
            }
            responseTime = now();
            status = response.getCode();
            headers = selectedHeaders(response);
            if (response.getEntity() != null) {
                var stream = response.getEntity().getContent();
                byte[] buffer = new byte[4096];
                while (body.size() <= MAX_BYTES) {
                    int n = stream.read(buffer, 0, Math.min(buffer.length, MAX_BYTES + 1 - body.size()));
                    if (n == -1) break;
                    body.write(buffer, 0, n);
                }
                if (body.size() > MAX_BYTES) {
                    failure = "BODY_TOO_LARGE";
                    request.cancel(); // Avoid draining a possibly endless entity on close.
                }
            }
        } catch (IOException e) {
            if (failure == null) {
                failure = request.isCancelled() || e instanceof SocketTimeoutException
                        ? "TIMEOUT" : "NETWORK_ERROR";
            }
        } finally {
            deadline.cancel(false);
        }
        long duration = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begin);
        if (failure == null && request.isCancelled()) failure = "TIMEOUT";
        return new Result(start, responseTime, duration, status, headers, body.toByteArray(), failure);
    }

    private Map<String, String> selectedHeaders(ClassicHttpResponse response) {
        Map<String, String> headers = new HashMap<>();
        var type = response.getFirstHeader("Content-Type");
        if (type != null && type.getValue() != null) {
            String media = type.getValue().split(";", 2)[0].strip();
            if (media.matches("(?i)(application|text)/(json|xml|plain|html|problem[+]json|octet-stream)")) {
                headers.put("Content-Type", media);
            }
        }
        var length = response.getFirstHeader("Content-Length");
        if (length != null && length.getValue() != null && length.getValue().matches("[0-9]{1,19}")) {
            headers.put("Content-Length", length.getValue());
        }
        // Never shorten a delay because an earlier duplicate header was empty or lower.
        var retries = response.getHeaders("Retry-After");
        if (retries.length > 0) {
            long delay = 0;
            var received = now();
            for (var retry : retries) delay = Math.max(delay, retrySeconds(retry.getValue(), received));
            headers.put("Retry-After", Long.toString(delay));
        }
        return Map.copyOf(headers);
    }

    static long retrySeconds(String value, Instant now) {
        if (value == null) return 60;
        value = value.strip().replaceFirst("^0+(?=[0-9])", "");
        if (value.matches("[0-9]{1,12}")) return Long.parseLong(value);
        if (value.matches("[0-9]+")) return 999999999999L;
        try {
            var date = java.time.ZonedDateTime.parse(value, java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME);
            return Math.max(0, date.toEpochSecond() - now.getEpochSecond());
        } catch (java.time.DateTimeException ignored) {
            return 60;
        }
    }

    private Instant now() { return Instant.now().truncatedTo(ChronoUnit.MICROS); }

    @PreDestroy
    void close() throws IOException {
        timer.shutdownNow();
        http.close();
    }
}
