package io.github.zohijink.mapi;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

final class MonitorTraffic {
    private MonitorTraffic() {}

    // Each client issues one request at a time. Exclude thread startup from elapsed time.
    static Map<Integer, Long> run(HttpClient client, HttpRequest request, int clients, int perClient)
            throws Exception {
        var ready = new CountDownLatch(clients);
        var start = new CountDownLatch(1);
        int n = clients * perClient;
        long[] nanos = new long[n];
        int[] statuses = new int[n];
        var tasks = new ArrayList<Future<Void>>();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < clients; i++) {
                int offset = i * perClient;
                tasks.add(pool.submit(() -> {
                    ready.countDown();
                    if (!start.await(10, TimeUnit.SECONDS)) throw new AssertionError("Start timed out");
                    for (int j = offset; j < offset + perClient; j++) {
                        long begin = System.nanoTime();
                        var response = client.send(request, HttpResponse.BodyHandlers.discarding());
                        nanos[j] = System.nanoTime() - begin;
                        statuses[j] = response.statusCode();
                    }
                    return null;
                }));
            }
            if (!ready.await(10, TimeUnit.SECONDS)) throw new AssertionError("Clients not ready");
            long begin = System.nanoTime();
            start.countDown();
            for (var task : tasks) task.get();
            double seconds = (System.nanoTime() - begin) / 1e9;
            var counts = new TreeMap<Integer, Long>();
            for (int code : statuses) counts.merge(code, 1L, Long::sum);
            Arrays.sort(nanos);
            System.out.printf(Locale.ROOT,
                    "MONITOR_LOAD %s clients=%d n=%d status=%s req/s=%.1f p50=%.2fms p95=%.2fms p99=%.2fms%n",
                    request.method(), clients, n, counts, n / seconds, nanos[(n-1)/2] / 1e6,
                    nanos[(int) Math.ceil(n * .95)-1] / 1e6, nanos[(int) Math.ceil(n * .99)-1] / 1e6);
            return counts;
        }
    }
}
