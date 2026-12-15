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
