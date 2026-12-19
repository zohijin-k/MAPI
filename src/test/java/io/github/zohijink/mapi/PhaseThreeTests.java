package io.github.zohijink.mapi;

import io.github.zohijink.mapi.client.MockTargets;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import static io.github.zohijink.mapi.TestDatabase.DB;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"mapi.timeout-ms=850", "mapi.daily-limit=3"})
@Import(MockTargets.class)
class PhaseThreeTests {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", DB::getJdbcUrl);
        properties.add("spring.datasource.username", DB::getUsername);
        properties.add("spring.datasource.password", DB::getPassword);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired MockTargets.Fixture fixture;
    private ApiHttp http;

    @BeforeEach
    void setup(@Value("${local.server.port}") int port) {
        http = new ApiHttp(port);
        jdbc.update("delete from provider_budget");
        MockTargets.publicHits.set(0);
    }

    private long register(String target) throws Exception {
        return http.request("apis", """
                {"name":"공공 실습","target":"%s","method":"GET",
                 "parameters":{"pageNo":1,"numOfRows":2,"type":"json"}}
                """.formatted(target), 201).get("id").asLong();
    }

    private JsonNode run(long id, int page, String type, int status) throws Exception {
        return http.request("apis/" + id + "/executions",
                "{\"pageNo\":" + page + ",\"type\":\"" + type + "\"}", status);
    }

    @Test
    void bothFormatsHaveComparableShapesAndSafeHistory() throws Exception {
        long id = register("tago");
        var json = http.execute(id);
        assertThat(json.at("/success").asBoolean()).as(json.toString()).isTrue();
        assertThat(json.at("/observation/report/page/hasNext").asBoolean()).isTrue();
        assertThat(json.at("/observation/report/page/pages").asInt()).isEqualTo(2);
        var xml = run(id, 2, "xml", 201);
        assertThat(xml.at("/observation/format").asString()).isEqualTo("XML");
        assertThat(xml.at("/observation/report/page/received").asInt()).isEqualTo(1);
        assertThat(xml.at("/observation/report/page/hasNext").asBoolean()).isFalse();
        assertThat(xml.at("/observation/requestUrl").asString()).contains("gpsLati=36.3", "_type=xml");
        var comparison = http.get("executions/" + json.get("id") + "/compare?with=" + xml.get("id"), 200);
        assertThat(comparison.at("/coverage").asString()).isEqualTo("COMPLETE");
        assertThat(http.get("executions/" + xml.get("id"), 200)).isEqualTo(xml);
        for (var row : jdbc.queryForList("select observation::text from api_execution where api_id=?", String.class, id)) {
            assertThat(row).contains("nodenm").doesNotContain("private-", "serviceKey", "incoming-secret");
        }
    }

    @Test
    void distinguishesGatewayAndBusinessErrorsEvenAt200() throws Exception {
        long id = register("kma");
        var business = run(id, 3, "json", 201);
        assertThat(business.at("/externalStatus").asInt()).isEqualTo(200);
        assertThat(business.at("/failure").asString()).isEqualTo("API_ERROR");
        assertThat(business.at("/observation/requestUrl").asString()).contains("dataType=JSON", "base_date=", "nx=55");
        var gateway = run(id, 4, "json", 201);
        assertThat(gateway.at("/observation/report/code").asString()).isEqualTo("30");
        assertThat(gateway.at("/failure").asString()).isEqualTo("API_ERROR");
        assertThat(gateway.toString()).doesNotContain("private-");
        assertThat(MockTargets.publicHits.get()).isEqualTo(2);
    }

    @Test
    void retryCountsAndLastSlotCannotRetry() throws Exception {
        long id = register("tago");
        var first = run(id, 5, "json", 201);
        assertThat(first.at("/observation/report/attempts").size()).isEqualTo(2);
        assertThat(first.at("/failure").asString()).isEqualTo("HTTP_ERROR");
        var last = run(id, 5, "xml", 201);
        assertThat(last.at("/observation/report/used").asInt()).isEqualTo(3);
        assertThat(last.at("/observation/report/attempts").size()).isEqualTo(1);
        run(register("tago"), 2, "json", 429);
        assertThat(MockTargets.publicHits.get()).isEqualTo(3);
    }

    @Test
    void provider429BlocksOtherDefinitionsButNotOtherProviders() throws Exception {
        var row = run(register("kma"), 6, "json", 201);
        assertThat(row.at("/externalStatus").asInt()).isEqualTo(429);
        assertThat(row.at("/observation/report/blockedUntil").isString()).isTrue();
        run(register("kma"), 1, "xml", 429);
        assertThat(http.execute(register("tago")).get("success").asBoolean()).isTrue();
        assertThat(MockTargets.publicHits.get()).isEqualTo(2);
    }

    @Test
    void retryCanRecoverWithinOneHistoryRow() throws Exception {
        long id = register("tago");
        var row = run(id, 9, "json", 201);
        assertThat(row.at("/success").asBoolean()).isTrue();
        assertThat(row.at("/observation/report/attempts/0/status").asInt()).isEqualTo(502);
        assertThat(row.at("/observation/report/attempts/1/status").asInt()).isEqualTo(200);
        assertThat(row.at("/observation/report/used").asInt()).isEqualTo(2);
        assertThat(http.get("apis/" + id + "/executions", 200).size()).isEqualTo(1);
    }

    @Test
    void serviceUnavailableWithRetryAfterDoesNotSleepAndRetry() throws Exception {
        long id = register("kma");
        var row = run(id, 10, "json", 201);
        assertThat(row.at("/externalStatus").asInt()).isEqualTo(503);
        run(id, 2, "json", 429);
        assertThat(MockTargets.publicHits.get()).isEqualTo(1);
    }

    @Test
    void dailyProviderCodeSurvivesNewBudgetInstanceAndKoreanDateRollsOver() throws Exception {
        long id = register("tago");
        var row = run(id, 11, "xml", 201);
        assertThat(row.at("/observation/report/code").asString()).isEqualTo("22");
        var other = new io.github.zohijink.mapi.service.CallBudget(jdbc, 3);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> other.reserve("tago", "other", null))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("429");
        jdbc.update("""
                update provider_budget set budget_date=budget_date-1, used=3,
                blocked_until=clock_timestamp()-interval '5 seconds' where provider='tago'
                """);
        var next = http.execute(id);
        assertThat(next.at("/observation/report/used").asInt()).isEqualTo(1);
    }

    @Test
    void rejectsCredentialTextBeforePersistence() throws Exception {
        String body = "{\"name\":\"serviceKey=private-data\",\"target\":\"kma\",\"method\":\"GET\"}";
        assertThat(http.request("apis", body, 400).toString()).doesNotContain("private-data");
        assertThat(MockTargets.publicHits.get()).isZero();
    }

    @Test
    void timeoutIsNotRetriedOrParsed() throws Exception {
        var row = run(register("kma"), 7, "xml", 201);
        assertThat(row.at("/failure").asString()).isEqualTo("TIMEOUT");
        assertThat(row.at("/observation/shape").isNull()).isTrue();
        assertThat(MockTargets.publicHits.get()).isEqualTo(1);
    }

    @Test
    void onePhysicalCallAcrossConcurrentDefinitions() throws Exception {
        // TAGO's query stays identical across the hour. KMA's base_time changes.
        long first = register("tago"), second = register("tago");
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<JsonNode> call;
            try (var gate = fixture.holdNextProviderResponse()) {
                call = pool.submit(() -> run(first, 1, "json", 201));
                assertThat(gate.awaitRequest()).as("first call reached provider").isTrue();
                // A different page must also be blocked by the active provider lease.
                assertThat(run(second, 2, "json", 409).at("/message").asString())
                        .as("competing call").contains("처리 중");
            }
            assertThat(call.get(10, TimeUnit.SECONDS).at("/success").asBoolean())
                    .as("first call succeeded").isTrue();
            assertThat(run(second, 1, "json", 409).at("/message").asString())
                    .as("duplicate after release").contains("2초");
            assertThat(http.get("apis/" + second + "/executions", 200).size()).isZero();
            assertThat(MockTargets.publicHits.get()).isEqualTo(1);
        }
    }

    @Test
    void successfulResponseCanAlsoRequireWaiting() throws Exception {
        long id = register("tago");
        var row = run(id, 12, "json", 201);
        assertThat(row.at("/success").asBoolean()).isTrue();
        assertThat(row.at("/observation/report/blockedUntil").isString()).isTrue();
        run(id, 2, "json", 429);
        assertThat(MockTargets.publicHits.get()).isOne();
    }

    @Test
    void retryGatewayTimeoutUnlessBusinessError() throws Exception {
        long id = register("kma");
        var rejected = run(id, 14, "json", 201);
        assertThat(rejected.at("/observation/report/code").asString()).isEqualTo("30");
        assertThat(rejected.at("/observation/report/attempts").size()).isOne();
        var twice = run(id, 13, "json", 201);
        assertThat(twice.at("/externalStatus").asInt()).isEqualTo(504);
        assertThat(twice.at("/observation/report/attempts").size()).isEqualTo(2);
        assertThat(MockTargets.publicHits.get()).isEqualTo(3);
    }

    @Test
    void failedHistoryInsertCannotUndoDeliveryBudgetOrCooldown() throws Exception {
        long id = register("tago");
        jdbc.execute("alter table api_execution add constraint fail_test_insert check (api_id <> " + id + ")");
        try {
            var err = run(id, 6, "json", 500);
            assertThat(err.path("code").asString()).isEqualTo("EXECUTION_SAVE_FAILED");
            assertThat(err.toString()).doesNotContain("fail_test_insert", "private-", "SQL");
        } finally {
            jdbc.execute("alter table api_execution drop constraint fail_test_insert");
        }
        assertThat(http.get("apis/" + id + "/executions", 200).size()).isZero();
        run(id, 1, "json", 429);
        assertThat(MockTargets.publicHits.get()).isOne();
        assertThat(jdbc.queryForObject("select used from provider_budget where provider='tago'", Integer.class)).isOne();
    }

    @Test
    void lastSlotSerializesEightConcurrentExecutions() throws Exception {
        long id = register("tago");
        run(id, 1, "json", 201);
        run(id, 2, "json", 201);
        var gate = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var results = new java.util.ArrayList<Future<Integer>>();
            var client = java.net.http.HttpClient.newHttpClient();
            var uri = java.net.URI.create("http://127.0.0.1:" + http.port() + "/api/apis/" + id + "/executions");
            for (int i = 0; i < 8; i++) {
                var req = java.net.http.HttpRequest.newBuilder(uri).timeout(java.time.Duration.ofSeconds(5))
                        .header("Content-Type", "application/json")
                        .POST(java.net.http.HttpRequest.BodyPublishers.ofString("{\"pageNo\":8}")).build();
                results.add(pool.submit(() -> {
                    gate.await();
                    return client.send(req, java.net.http.HttpResponse.BodyHandlers.discarding()).statusCode();
                }));
            }
            gate.countDown();
            var codes = new java.util.ArrayList<Integer>();
            for (var result : results) codes.add(result.get());
            assertThat(codes).containsExactlyInAnyOrder(201,429,429,429,429,429,429,429);
        }
        assertThat(MockTargets.publicHits.get()).isEqualTo(3);
        assertThat(http.get("apis/" + id + "/executions", 200).size()).isEqualTo(3);
        assertThat(jdbc.queryForObject("select used from provider_budget where provider='tago'", Integer.class)).isEqualTo(3);
    }

    @Test
    void retryKeepsReservationWhileOtherProviderCanProgress() throws Exception {
        long first = register("kma"), second = register("kma"), independent = register("tago");
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<JsonNode> call;
            try (var gate = fixture.holdNextProviderResponse()) {
                call = pool.submit(() -> run(first, 5, "json", 201));
                assertThat(gate.awaitRequest()).as("first KMA attempt").isTrue();
                run(second, 1, "json", 409);
                assertThat(http.execute(independent).at("/success").asBoolean()).isTrue();
            }
            assertThat(call.get(10, TimeUnit.SECONDS).at("/observation/report/used").asInt()).isEqualTo(2);
            assertThat(MockTargets.publicHits.get()).isEqualTo(3);
        }
    }
}
