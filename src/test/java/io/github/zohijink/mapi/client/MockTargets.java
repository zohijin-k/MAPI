package io.github.zohijink.mapi.client;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

@TestConfiguration(proxyBeanMethods = false)
public class MockTargets {
    public static final String JSON = "{\"users\":[{\"name\":\"비밀값\",\"count\":3},true,null]}";
    public static final AtomicInteger publicHits = new AtomicInteger();
    public static final AtomicInteger redirectHits = new AtomicInteger();

    @Bean(destroyMethod = "close")
    Fixture fixture() throws IOException {
        return new Fixture();
    }

    @Bean
    @Primary
    TargetCatalog testCatalog(Fixture fixture) {
        var targets = new HashMap<String, URI>();
        for (String name : List.of("ok", "array", "bad", "error", "redirect", "large", "slow", "drip", "broken",
                "limit", "missing", "empty", "protocol", "delay", "invalid", "quota", "server", "xml",
                "business", "stations", "text", "tago", "kma")) {
            targets.put(name, URI.create("http://mock.test:" + fixture.server.getAddress().getPort() + "/" + name));
        }
        return new TargetCatalog(targets, fixture.server.getAddress().getAddress());
    }

    public static final class Fixture implements AutoCloseable {
        private final AtomicReference<ResponseGate> next = new AtomicReference<>();

        public ResponseGate holdNextProviderResponse() {
            var gate = new ResponseGate();
            if (!next.compareAndSet(null, gate)) throw new IllegalStateException("Gate already armed");
            return gate;
        }

        public final class ResponseGate implements AutoCloseable {
            private final CountDownLatch entered = new CountDownLatch(1);
            private final CountDownLatch release = new CountDownLatch(1);

            public boolean awaitRequest() throws InterruptedException {
                return entered.await(5, TimeUnit.SECONDS);
            }

            private void hold() throws InterruptedException, IOException {
                entered.countDown();
                if (!release.await(5, TimeUnit.SECONDS)) throw new IOException("Response gate timed out");
            }

            @Override public void close() {
                next.compareAndSet(this, null);
                release.countDown();
            }
        }

        private final HttpServer server;
        private final java.util.concurrent.ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();

        Fixture() throws IOException {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
            server.setExecutor(workers);
            server.createContext("/", this::respond);
            server.start();
        }

        private void respond(HttpExchange exchange) throws IOException {
            try (exchange) {
                String path = exchange.getRequestURI().getPath();
                if (path.equals("/tago") || path.equals("/kma")) {
                    var gate = next.getAndSet(null);
                    if (gate != null) gate.hold();
                    PublicFixtures.respond(exchange, path.equals("/kma"));
                    return;
                }
                if (!exchange.getRequestMethod().equals("GET")
                        || !"application/json".equals(exchange.getRequestHeaders().getFirst("Accept"))
                        || exchange.getRequestHeaders().containsKey("Authorization")
                        || exchange.getRequestHeaders().containsKey("Cookie")) {
                    exchange.sendResponseHeaders(403, -1);
                    return;
                }
                var headers = exchange.getResponseHeaders();
                headers.set("Content-Type", "application/json; charset=UTF-8");
                headers.set("Set-Cookie", "sid=private-cookie");
                headers.set("X-Api-Key", "private-key");
                if (path.equals("/delay")) Thread.sleep(180);
                if (path.equals("/xml")) headers.set("Content-Type", "application/xml");
                if (path.equals("/text")) headers.set("Content-Type", "text/plain");
                if (path.equals("/quota")) headers.set("Retry-After", "60");
                if (path.equals("/empty")) {
                    exchange.sendResponseHeaders(204, -1);
                    return;
                }
                if (path.equals("/slow")) Thread.sleep(2000);
                if (path.equals("/followed")) redirectHits.incrementAndGet();
                if (path.equals("/redirect")) headers.set("Location", "/followed");
                if (path.equals("/drip")) {
                    exchange.sendResponseHeaders(200, 0);
                    for (int i = 0; i < 60; i++) {
                        exchange.getResponseBody().write(' ');
                        exchange.getResponseBody().flush();
                        Thread.sleep(50);
                    }
                    return;
                }
                int status = switch (path) {
                    case "/error" -> 503;
                    case "/invalid" -> 400;
                    case "/quota" -> 429;
                    case "/server" -> 500;
                    case "/missing" -> 404;
                    case "/protocol" -> 601;
                    case "/redirect" -> 302;
                    default -> 200;
                };
                String body = switch (path) {
                    case "/array" -> "[1,false,null]";
                    case "/bad" -> "{bad";
                    case "/business" -> """
                            {"response":{"header":{"resultCode":"99","resultMsg":"demo"}}}
                            """;
                    case "/text" -> "not json";
                    case "/xml" -> "<?xml version='1.0'?><response><item/></response>";
                    case "/stations" -> stations(exchange.getRequestURI().getRawQuery());
                    case "/limit" -> '"' + "x".repeat(65534) + '"';
                    case "/large" -> "a".repeat(100000);
                    default -> JSON;
                };
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, path.equals("/broken") ? bytes.length + 50 :
                        path.equals("/large") ? 0 : bytes.length);
                exchange.getResponseBody().write(bytes);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }

        // Deterministic variants for learning. No real public dataset is involved.
        private String stations(String query) throws InterruptedException {
            boolean revised = query != null && query.matches("pageNo=2(&.*)?");
            Thread.sleep(revised ? 95 : 42);
            String fields = revised ? """
                    "temperature":"23", "humidity":45
                    """ : """
                    "temperature":21, "windSpeed":1.2
                    """;
            return """
                    {"response":{"header":{"resultCode":"00","resultMsg":"ok"},
                     "body":{"items":[{"station":"A",%s,"alert":null}],
                     "pageNo":%d,"totalCount":12}}}
                    """.formatted(fields, revised ? 2 : 1);
        }

        @Override
        public void close() {
            server.stop(0);
            workers.shutdownNow();
        }
    }
}
