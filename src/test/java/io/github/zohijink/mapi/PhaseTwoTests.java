package io.github.zohijink.mapi;

import io.github.zohijink.mapi.client.MockTargets;
import java.net.URI;
import java.net.http.*;
import java.util.UUID;
import io.github.zohijink.mapi.service.ApiService;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static io.github.zohijink.mapi.TestDatabase.DB;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "mapi.timeout-ms=850")
@Import(MockTargets.class)
class PhaseTwoTests {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", DB::getJdbcUrl);
        properties.add("spring.datasource.username", DB::getUsername);
        properties.add("spring.datasource.password", DB::getPassword);
    }

    @Autowired JdbcTemplate jdbc;
    private ApiHttp http;

    @BeforeEach
    void connect(@Value("${local.server.port}") int port) { http = new ApiHttp(port); }

    private static final String DEFINITION = """
            {"name":"날씨","method":"GET","target":"stations","description":"관측값",
             "documentationUrl":"https://example.org/help","parameters":{"pageNo":1,"numOfRows":10,"type":"json"}}
            """;
    @Autowired PlatformTransactionManager transactions;
    @Autowired ApiService apis;
    private final HttpClient client = HttpClient.newHttpClient();

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + http.port() + "/api/" + path))
                .header("Content-Type", "application/json");
    }

    @Test
    void editArchiveAndRollbackKeepOriginalHistory() throws Exception {
        long id = http.request("apis", DEFINITION, 201).get("id").asLong();
        var row = http.execute(id);
        String path = "apis/" + id;
        var update = request(path).PUT(HttpRequest.BodyPublishers.ofString(DEFINITION.replace("날씨", "기상"))).build();
        assertThat(client.send(update, HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(200);
        assertThat(http.get(path, 200).get("name").asString()).isEqualTo("기상");
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            apis.delete(id);
            assertThatThrownBy(() -> apis.get(id)).hasMessageContaining("404");
            status.setRollbackOnly();
        });
        http.get(path, 200);
        assertThat(client.send(request(path).DELETE().build(), HttpResponse.BodyHandlers.discarding()).statusCode())
                .isEqualTo(204);
        http.get(path, 404);
        http.request(path + "/executions", "", 404);
        assertThat(http.get("executions/" + row.get("id"), 200).at("/observation/apiName").asString()).isEqualTo("날씨");
        assertThat(http.get("dashboard", 200).get("registered").asLong())
                .isEqualTo(jdbc.queryForObject("select count(*) from api_definition where not deleted", Long.class));
    }

    @Test
    void compareActualRequestsAndAggregateEvenAfterFailures() throws Exception {
        long id = http.request("apis", DEFINITION, 201).get("id").asLong();
        var first = http.execute(id);
        var second = http.request("apis/" + id + "/executions", "{\"pageNo\":2}", 201);
        assertThat(second.at("/observation/requestUrl").asString()).endsWith("/stations?pageNo=2&numOfRows=10&_type=json");
        String comparison = "executions/" + first.get("id") + "/compare?with=";
        var result = http.get(comparison + second.get("id"), 200);
        assertThat(result.get("changes").size()).isEqualTo(3);
        assertThat(result.get("changes").toString()).contains("ADDED", "REMOVED", "TYPE", "humidity", "windSpeed", "temperature");
        assertThat(result.get("durationDeltaMs").asLong()).isEqualTo(second.get("durationMs").asLong() - first.get("durationMs").asLong());
        http.get(comparison + first.get("id"), 400);
        http.get(comparison + http.execute(http.register("quota")).get("id"), 400);
        assertThat(http.get("apis/" + id + "/executions?sort=asc&size=1", 200).get(0)).isEqualTo(first);
        http.get("executions?sort=invalid", 400);
        var dashboard = http.get("dashboard", 200);
        assertThat(dashboard.get("calls").asLong()).isEqualTo(jdbc.queryForObject("select count(*) from api_execution", Long.class));
        assertThat(dashboard.get("succeeded").asLong()).isEqualTo(jdbc.queryForObject("select count(*) from api_execution where success", Long.class));
        assertThat(dashboard.get("averageMs").asDouble()).isCloseTo(jdbc.queryForObject(
                "select avg(duration_ms) from api_execution", Double.class), within(0.001));
    }

    @Test
    void invalidOverridesAndCrossSiteCallsDoNotExecute() throws Exception {
        String path = "apis/" + http.register("ok") + "/executions";
        for (String value : new String[]{"\"pageNo\":1","\"serviceKey\":\"private\"","\"type\":\"xml&key=x\""}) {
            assertThat(http.request(path, "{" + value + "}", 400).toString()).doesNotContain("private");
        }
        for (String value : new String[]{"0","10001","1.2","\"1\""}) {
            http.request("apis", DEFINITION.replace("\"pageNo\":1", "\"pageNo\":" + value), 400);
        }
        http.request("apis", DEFINITION.replace("help", "help?serviceKey=private"), 400);
        var forged = request(path).header("Origin", "https://example.org")
                .header("X-Request-Id", "private").POST(HttpRequest.BodyPublishers.noBody()).build();
        var response = client.send(forged, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(403);
        UUID.fromString(response.headers().firstValue("X-Request-Id").orElseThrow());
        assertThat(http.get(path, 200).size()).isZero();
    }

    @Test
    void readsOldJsonbWithoutInventingNewMetadata() throws Exception {
        var run = http.execute(http.register("ok"));
        long id = run.get("id").asLong();
        jdbc.update("""
                update api_execution set observation =
                '{"requestHeaders":{},"responseHeaders":{},"bytesRead":2,"bodyComplete":true,
                  "shape":{"nodes":[{"parent":null,"index":null,"field":null,"type":"ARRAY"}],"truncated":false}}'
                where id=?
                """, id);
        var row = http.get("executions/" + id, 200);
        assertThat(row.at("/observation/shape/nodes/0/length").isNull()).isTrue();
        assertThat(row.at("/observation/requestUrl").isNull()).isTrue();
    }

    @ParameterizedTest
    @CsvSource({"invalid,400,HTTP_ERROR","quota,429,HTTP_ERROR","server,500,HTTP_ERROR",
            "business,200,API_ERROR","xml,200,UNSUPPORTED_XML","text,200,INVALID_JSON"})
    void separatesStatusFromAnalysis(String target, int status, String failure) throws Exception {
        var row = http.execute(http.register(target));
        assertThat(row.get("externalStatus").asInt()).isEqualTo(status);
        assertThat(row.get("failure").asString()).isEqualTo(failure);
        if (target.equals("quota")) assertThat(row.at("/observation/responseHeaders/Retry-After").asString()).isEqualTo("60");
        assertThat(http.get("executions?size=1", 200).get(0)).isEqualTo(row);
    }
}
