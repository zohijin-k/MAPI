package io.github.zohijink.mapi;

import io.github.zohijink.mapi.client.MockTargets;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import static org.assertj.core.api.Assertions.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static io.github.zohijink.mapi.TestDatabase.DB;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "mapi.timeout-ms=850")
@Import(MockTargets.class)
class MapiApplicationTests {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", DB::getJdbcUrl);
        properties.add("spring.datasource.username", DB::getUsername);
        properties.add("spring.datasource.password", DB::getPassword);
    }

    @Test
    void contextLoads() {
    }

    @Autowired JdbcTemplate jdbc;
    private ApiHttp http;

    @BeforeEach
    void connect(@Value("${local.server.port}") int port) {
        http = new ApiHttp(port);
    }

    @Test
    void healthRegistrationAndPaging() throws Exception {
        assertThat(http.get("health", 200).get("status").asString()).isEqualTo("UP");
        var api = http.request("apis", """
                {"name":"  실험  ","method":"GET"}
                """, 201);
        long id = api.get("id").asLong();
        assertThat(api.get("name").asString()).isEqualTo("실험");
        assertThat(http.get("apis/" + id, 200)).isEqualTo(api);
        assertThat(http.get("apis?size=1", 200).get(0)).isEqualTo(api);
        http.request("apis/" + id + "/executions", "", 422);
        assertThat(http.get("apis/" + id + "/executions", 200).size()).isZero();
        http.get("apis?size=101", 400);
        http.get("apis?page=-1", 400);
        http.get("apis/abc", 400);
        http.get("apis/0", 404);
        http.get("apis/0/executions", 404);
        http.request("apis/0/executions", "", 404);
        http.get("executions/0", 404);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"name\":true,\"method\":\"GET\"}", "{\"name\":1.5,\"method\":\"GET\"}",
            "{\"name\":\"x\",\"name\":\"y\",\"method\":\"GET\"}",
            "{\"name\":\"x\",\"method\":\"GET\",\"target\":\"http://127.0.0.1\"}",
            "{}", "{", "null", "{\"method\":\"GET\",\"name\":\" \"}",
            "{\"name\":\"x\",\"method\":\"get\"}", "{\"name\":\"x\",\"method\":\"TRACE\"}",
            "{\"name\":\"x\",\"method\":\"GET\",\"target\":\"unknown\"}",
            "{\"name\":\"x\",\"method\":\"GET\",\"url\":\"http://localhost\"}",
            "{\"name\":\"x\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"private\"}}",
            "{\"name\":\"x\",\"method\":\"GET\"} {}", "{\"name\":123,\"method\":\"GET\"}"
    })
    void rejectsBadInput(String body) throws Exception {
        var error = http.request("apis", body, 400);
        assertThat(error.has("code")).isTrue();
        assertThat(error.toString()).doesNotContain("private");
    }

    @Test
    void enforcesNameLimitsBeforeWriting() throws Exception {
        String body = """
                {"name":"%s","method":"GET"}
                """;
        http.request("apis", body.formatted("가".repeat(100)), 201);
        int before = jdbc.queryForObject("select count(*) from api_definition", Integer.class);
        http.request("apis", body.formatted("가".repeat(101)), 400);
        http.request("apis", " ".repeat(20000) + body.formatted("tiny"), 400);
        http.request("apis", body.formatted("x" + "\\u0000"), 400);
        assertThat(jdbc.queryForObject("select count(*) from api_definition", Integer.class)).isEqualTo(before);
    }

    @Test
    void acceptsExactly64KiBWithoutSavingTheValue() throws Exception {
        var row = http.execute(http.register("limit"));
        assertThat(row.get("success").asBoolean()).isTrue();
        assertThat(row.at("/observation/bytesRead").asInt()).isEqualTo(65536);
        assertThat(row.at("/observation/bodyComplete").asBoolean()).isTrue();
        assertThat(row.at("/observation/shape/nodes/0/type").asString()).isEqualTo("STRING");
        assertThat(row.toString()).hasSizeLessThan(1000);
    }

    @Test
    void registersButDoesNotRunOtherMethods() throws Exception {
        for (String method : new String[]{"POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}) {
            long id = http.request("apis", """
                    {"name":"other","method":"%s","target":"ok"}
                    """.formatted(method), 201).get("id").asLong();
            http.request("apis/" + id + "/executions", "", 422);
            assertThat(http.get("apis/" + id + "/executions", 200).size()).isZero();
        }
    }

    @Test
    void observesAndStoresOnlyMetadata() throws Exception {
        long id = http.register("ok");
        var row = http.execute(id);
        assertThat(row.get("apiId").asLong()).isEqualTo(id);
        assertThat(row.get("method").asString()).isEqualTo("GET");
        assertThat(row.get("success").asBoolean()).isTrue();
        assertThat(row.get("externalStatus").asInt()).isEqualTo(200);
        assertThat(row.get("durationMs").asLong()).isNotNegative();
        assertThat(row.get("requestedAt").isString()).isTrue();
        assertThat(row.get("respondedAt").isString()).isTrue();
        var obs = row.get("observation");
        assertThat(obs.get("requestHeaders").get("Accept").asString()).isEqualTo("application/json");
        assertThat(obs.get("responseHeaders").get("Content-Type").asString()).isEqualTo("application/json");
        assertThat(obs.get("bytesRead").asInt()).isEqualTo(MockTargets.JSON.getBytes(StandardCharsets.UTF_8).length);
        var nodes = obs.get("shape").get("nodes");
        assertThat(nodes.get(0).get("type").asString()).isEqualTo("OBJECT");
        assertThat(nodes.get(1).get("field").asString()).isEqualTo("users");
        assertThat(nodes.get(1).get("type").asString()).isEqualTo("ARRAY");
        assertThat(nodes.get(2).get("index").asInt()).isZero();
        assertThat(nodes.get(3).get("parent").asInt()).isEqualTo(2);
        assertThat(nodes.get(3).get("type").asString()).isEqualTo("STRING");
        assertThat(nodes.get(4).get("type").asString()).isEqualTo("NUMBER");
        assertThat(nodes.get(5).get("type").asString()).isEqualTo("BOOLEAN");
        assertThat(nodes.get(6).get("type").asString()).isEqualTo("NULL");
        long execution = row.get("id").asLong();
        assertThat(http.get("executions/" + execution, 200)).isEqualTo(row);
        assertThat(http.get("apis/" + id + "/executions", 200).get(0)).isEqualTo(row);
        assertThat(jdbc.queryForObject("select observation::text from api_execution where id=?",
                String.class, execution)).doesNotContain("private-key", "private-cookie", "비밀값", "incoming-secret");
    }

    @ParameterizedTest
    @CsvSource({"error,503,HTTP_ERROR", "missing,404,HTTP_ERROR", "empty,204,INVALID_JSON", "bad,200,INVALID_JSON", "redirect,302,HTTP_ERROR",
            "large,200,BODY_TOO_LARGE", "slow,,TIMEOUT", "protocol,,NETWORK_ERROR", "drip,200,TIMEOUT", "broken,200,NETWORK_ERROR"})
    void recordsFailures(String target, Integer status, String reason) throws Exception {
        var row = http.execute(http.register(target));
        assertThat(row.get("success").asBoolean()).as(row.toString()).isFalse();
        assertThat(row.get("failure").asString()).as(row.toString()).isEqualTo(reason);
        assertThat(row.get("externalStatus").isNull() ? null : row.get("externalStatus").asInt()).isEqualTo(status);
        assertThat(row.get("respondedAt").isNull()).isEqualTo(status == null);
        assertThat(http.get("executions/" + row.get("id").asLong(), 200)).isEqualTo(row);
        assertThat(MockTargets.redirectHits.get()).isZero();
        var obs = row.get("observation");
        if (target.equals("large")) assertThat(obs.get("bytesRead").asInt()).isEqualTo(65537);
        if (reason.equals("TIMEOUT")) assertThat(row.get("durationMs").asLong()).isBetween(650L, 1900L);
        assertThat(obs.get("bodyComplete").asBoolean())
                .isEqualTo(reason.equals("HTTP_ERROR") || reason.equals("INVALID_JSON"));
        assertThat(obs.get("shape").isNull()).isEqualTo(!reason.equals("HTTP_ERROR"));
    }

    @Test
    void concurrentCreatesAndCallsRemainDistinct() throws Exception {
        long shared = http.register("array");
        try (var pool = Executors.newFixedThreadPool(6)) {
            var registrations = new ArrayList<Future<Long>>();
            var calls = new ArrayList<Future<JsonNode>>();
            for (int i = 0; i < 12; i++) {
                registrations.add(pool.submit(() -> http.register("ok")));
                calls.add(pool.submit(() -> http.execute(shared)));
            }
            var apiIds = new HashSet<Long>();
            var callIds = new HashSet<Long>();
            for (var reg : registrations) apiIds.add(reg.get());
            for (var call : calls) {
                var row = call.get();
                assertThat(row.at("/observation/shape/nodes/0/type").asString()).isEqualTo("ARRAY");
                assertThat(row.get("apiId").asLong()).isEqualTo(shared);
                callIds.add(row.get("id").asLong());
            }
            assertThat(apiIds).hasSize(12);
            assertThat(callIds).hasSize(12);
            var history = http.get("apis/" + shared + "/executions", 200);
            assertThat(history.size()).isEqualTo(12);
            for (var row : history) assertThat(callIds.remove(row.get("id").asLong())).isTrue();
            assertThat(http.get("apis/" + shared + "/executions?size=5&page=2", 200).size()).isEqualTo(2);
        }
    }

    @Test
    void databaseRejectsOrphansAndContradictoryOutcomes() throws Exception {
        long id = http.register("ok");
        var row = http.execute(id);
        long execution = row.get("id").asLong();
        assertThatThrownBy(() -> jdbc.update("update api_execution set api_id=0 where id=?", execution))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("update api_execution set success=false where id=?", execution))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(http.get("executions/" + execution, 200)).isEqualTo(row);
    }
}
