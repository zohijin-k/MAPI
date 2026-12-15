package io.github.zohijink.mapi.client;

import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import static org.assertj.core.api.Assertions.*;

class HttpBoundaryTests {
    private final InetAddress local = InetAddress.getLoopbackAddress();

    private ExternalApiClient client(URI target) {
        return new ExternalApiClient(new TargetCatalog(Map.of("sample", target), local), 850);
    }

    @Test
    void connectionRefusedBeforeHttpHasNoStatusOrBody() throws Exception {
        URI target;
        try (var listener = new ServerSocket(0, 1, local)) {
            target = URI.create("http://mock.test:" + listener.getLocalPort() + "/");
        }
        var client = client(target);
        try {
            var result = client.get(target);
            assertThat(result.failure()).isEqualTo("NETWORK_ERROR");
            assertThat(result.status()).isNull();
            assertThat(result.response()).isNull();
            assertThat(result.bytes()).isEmpty();
        } finally {
            client.close();
        }
    }

    @Test
    @Timeout(10)
    void httpsConnectionTimesOutDuringHandshakeBeforeAnyHttpResponse() throws Exception {
        // TCP can connect but the loopback peer never sends its TLS ServerHello.
        try (var listener = new ServerSocket(0, 1, local)) {
            var target = URI.create("https://mock.test:" + listener.getLocalPort() + "/");
            var client = client(target);
            try {
                var result = client.get(target);
                assertThat(result.failure()).isEqualTo("TIMEOUT");
                assertThat(result.status()).isNull();
                assertThat(result.response()).isNull();
                assertThat(result.bytes()).isEmpty();
                assertThat(result.durationMs()).isBetween(700L, 5000L);
            } finally {
                client.close();
            }
        }
    }

    @Test
    void keepsLongestDelayAndOnlyMediaTypeFromUnexpectedHeaders() throws Exception {
        var server = HttpServer.create(new InetSocketAddress(local, 0), 0);
        server.createContext("/approved", exchange -> {
            try (exchange) {
                var headers = exchange.getResponseHeaders();
                headers.add("Retry-After", "00000000000000002");
                headers.add("Retry-After", "45");
                headers.set("Content-Type", "text/plain; private=fixture");
                headers.set("Set-Cookie", "sid=fixture");
                exchange.sendResponseHeaders(503, 2);
                exchange.getResponseBody().write(new byte[]{'{', '}'});
            }
        });
        server.start();
        var target = URI.create("http://mock.test:" + server.getAddress().getPort() + "/approved");
        var client = client(target);
        try {
            var result = client.get(target);
            assertThat(result.status()).isEqualTo(503);
            assertThat(result.headers()).containsExactlyInAnyOrderEntriesOf(
                    Map.of("Content-Type", "text/plain", "Content-Length", "2", "Retry-After", "45"));
            assertThatIllegalStateException().isThrownBy(() -> client.get(target.resolve("/other")));
            assertThatIllegalStateException().isThrownBy(() -> client.get(URI.create(target + "?apiKey=fixture")));
        } finally {
            server.stop(0);
            client.close();
        }
    }

    @Test
    void rejectsCredentialAssignmentsAndKeepsPublicText() {
        var catalog = new TargetCatalog("", "");
        for (String value : new String[]{"serviceKey%3dfixture", "Service%4Bey%3Afixture",
                "Authorization: Bearer fixture", "X-API-Key: fixture", "access_token=fixture",
                "Cookie: sid=fixture", "{\"password\":\"fixture\"}"}) {
            assertThat(catalog.containsCredential(value)).as(value).isTrue();
        }
        assertThat(catalog.containsCredential("API key 사용 안내 · 성공률 80%")).isFalse();
        assertThatIllegalArgumentException().isThrownBy(() ->
                new TargetCatalog("https://example.org/serviceKey%3Dfixture", "1.1.1.1"))
                .withMessageNotContaining("fixture");
    }
}
