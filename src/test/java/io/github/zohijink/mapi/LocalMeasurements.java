package io.github.zohijink.mapi;

import com.sun.management.ThreadMXBean;
import io.github.zohijink.mapi.analysis.ProviderAnalyzer;
import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.MockTargets;
import io.github.zohijink.mapi.client.Provider;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.Executors;
import org.springframework.boot.builder.SpringApplicationBuilder;

import static io.github.zohijink.mapi.TestDatabase.DB;

// Diagnostic samples only. No wall-clock thresholds are used by the CI suite.
public class LocalMeasurements {
    private static final ThreadMXBean MEMORY = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
    private static volatile Object observed;

    interface Operation { Object run() throws Exception; }

    static void sample(String label, int warmup, int n, Operation operation) throws Exception {
        for (int i = 0; i < warmup; i++) observed = operation.run();
        long[] times = new long[n];
        long initial = MEMORY.getCurrentThreadAllocatedBytes();
        for (int i = 0; i < n; i++) {
            long start = System.nanoTime();
            observed = operation.run();
            times[i] = System.nanoTime() - start;
        }
        long bytes = MEMORY.getCurrentThreadAllocatedBytes() - initial;
        Arrays.sort(times);
        System.out.printf(Locale.ROOT, "MEASURE %s warmup=%d n=%d p50=%.3fms p95=%.3fms caller_alloc=%dB/op%n",
                label, warmup, n, times[(n - 1) / 2] / 1e6, times[(int) Math.ceil(n * .95) - 1] / 1e6, bytes / n);
    }

    // Seed only the disposable Testcontainers database. No monitored host is contacted.
    private static void measureMonitorHistory(ApiHttp http) throws Exception {
        try (var connection = DB.createConnection(""); var stmt = connection.createStatement()) {
            stmt.executeUpdate("""
                    with project as (
                        insert into monitor_project(name, repository) values ('History sample', '') returning id
                    ), service as (
                        insert into monitored_service(name, category, description, project, environment, origin, project_id)
                        select 'History sample', 'test', '', '', 'Mock', 'http://history.invalid', id from project
                        returning id
                    ), endpoints as (
                        insert into monitored_endpoint(service_id, path, kind)
                        select id, '/' || n, 'WEB' from service cross join generate_series(1,10) n returning id
                    )
                    insert into observation(endpoint_id, requested_at, automatic, status, duration_ms,
                                            bytes_read, complete, attempts, scope_changed)
                    select id, now() - n * interval '15 minutes', true, 200, 80, 128, true, 1, false
                    from endpoints cross join generate_series(1,5000) n
                    """);
            stmt.execute("analyze observation");
        }
        for (int page : new int[]{0, 2499}) {
            String path = "monitor/history?withTotal=true&size=20&page=" + page;
            sample("monitor_20_of_50000_page_" + page, 10, 50, () -> {
                var result = http.get(path, 200);
                if (result.path("total").asLong() != 50_000 || result.path("items").size() != 20)
                    throw new AssertionError("Unexpected observation count");
                return result;
            });
        }
    }

    public static void main(String[] args) throws Exception {
        var analyzer = new ProviderAnalyzer(new ResponseAnalyzer());
        for (String input : new String[]{
                """
                {"response":{"header":{"resultCode":"00"},"body":{"pageNo":1,"numOfRows":100,
                "totalCount":100,"items":{"item":[%s]}}}}
                """.formatted(String.join(",", java.util.Collections.nCopies(100, "{\"nodeid\":1,\"nodenm\":\"test\"}"))),
                """
                <response><header><resultCode>00</resultCode></header><body><pageNo>1</pageNo>
                <numOfRows>100</numOfRows><totalCount>100</totalCount><items>%s</items></body></response>
                """.formatted("<item><nodeid>1</nodeid><nodenm>test</nodenm></item>".repeat(100))}) {
            byte[] body = input.getBytes(StandardCharsets.UTF_8);
            var result = analyzer.inspect(Provider.TAGO, body);
            if (result.failure() != null || !result.shape().truncated()) throw new AssertionError();
            sample(result.format() + " bytes=" + body.length + " nodes=" + result.shape().nodes().size(),
                    200, 1000, () -> analyzer.inspect(Provider.TAGO, body));
        }
        try (var app = new SpringApplicationBuilder(MapiApplication.class, MockTargets.class).run(
                "--server.port=0", "--mapi.timeout-ms=850", "--mapi.sample.url=", "--mapi.sample.ip=",
                "--mapi.live.provider=", "--mapi.live.ip=", "--spring.datasource.url=" + DB.getJdbcUrl(),
                "--spring.datasource.username=" + DB.getUsername(), "--spring.datasource.password=" + DB.getPassword())) {
            var http = new ApiHttp(app.getEnvironment().getRequiredProperty("local.server.port", Integer.class));
            long id = http.register("ok");
            sample("sequential_GET_and_save", 0, 200, () -> {
                var run = http.execute(id);
                if (!run.get("success").asBoolean()) throw new AssertionError();
                return run;
            });
            if (http.get("dashboard", 200).get("calls").asInt() != 200) throw new AssertionError();
            sample("history_20_of_200", 10, 50, () -> http.get("apis/" + id + "/executions", 200));
            sample("compare_1_200", 10, 50, () -> http.get("executions/1/compare?with=200", 200));
            measureMonitorHistory(http);
            long slow = http.register("slow");
            try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
                var pending = executor.submit(() -> http.execute(slow));
                Thread.sleep(100);
                sample("normal_during_timeout", 0, 5, () -> http.execute(id));
                System.out.println("MEASURE pending=" + !pending.isDone() + " final=" + pending.get().get("failure"));
            }
        }
    }
}
