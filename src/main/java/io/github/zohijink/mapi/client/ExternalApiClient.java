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

    public record Result(Instant start, Instant response, long durationMs, Integer status,
                         Map<String, String> headers, byte[] bytes, String failure) {}

    public ExternalApiClient(TargetCatalog targets, @Value("${mapi.timeout-ms:3000}") int timeoutMs) {
        if (timeoutMs < 100 || timeoutMs > 10000) throw new IllegalArgumentException("Invalid timeout");
        this.timeoutMs = timeoutMs;
        Timeout timeout = Timeout.ofMilliseconds(timeoutMs);
        var limits = Http1Config.custom().setMaxHeaderCount(64).setMaxLineLength(4096).build();
        var pool = PoolingHttpClientConnectionManagerBuilder.create()
                .setDnsResolver(targets.resolver())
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
        HttpGet request = new HttpGet(target);
        REQUEST_HEADERS.forEach(request::setHeader);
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
            if (media.matches("[a-zA-Z0-9.+_-]{1,32}/[a-zA-Z0-9.+_-]{1,64}")) headers.put("Content-Type", media);
        }
        var length = response.getFirstHeader("Content-Length");
        if (length != null && length.getValue() != null && length.getValue().matches("[0-9]{1,19}")) {
            headers.put("Content-Length", length.getValue());
        }
        var retry = response.getFirstHeader("Retry-After");
        if (retry != null && retry.getValue() != null && retry.getValue().matches("[0-9]{1,8}")) {
            headers.put("Retry-After", retry.getValue());
        }
        return Map.copyOf(headers);
    }

    private Instant now() { return Instant.now().truncatedTo(ChronoUnit.MICROS); }

    @PreDestroy
    void close() throws IOException {
        timer.shutdownNow();
        http.close();
    }
}
