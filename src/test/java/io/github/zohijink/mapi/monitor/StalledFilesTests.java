package io.github.zohijink.mapi.monitor;

import com.sun.net.httpserver.HttpServer;
import io.github.zohijink.mapi.MapiApplication;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.*;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.support.GenericApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;
import static org.assertj.core.api.Assertions.assertThat;

class StalledFilesTests {
    // The dashboard once kept a connection while it waited for these files. Ten hung
    // requests emptied the pool, and the scheduler stopped with them.
    @Test
    void dashboardAndScheduledChecksOutliveAHangingSharedFolder(@TempDir Path dir) throws Exception {
        ProbeWatchTests.heartbeat(dir,"OK");
        var watch=new ProbeWatchTests.Stalling(dir.toString());
        var target=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        target.createContext("/",exchange -> {
            try (exchange) {
                var body="{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type","application/json");
                exchange.sendResponseHeaders(200,body.length);
                exchange.getResponseBody().write(body);
            }
        });
        target.start();
        String origin="http://127.0.0.1:"+target.getAddress().getPort();
        try (var pg=new PostgreSQLContainer("postgres:17-alpine")) {
            pg.start();
            try (var app=new SpringApplicationBuilder(MapiApplication.class)
                    .initializers((GenericApplicationContext context) -> context.registerBean("stalling",ProbeWatch.class,
                            () -> watch,bean -> bean.setPrimary(true)))
                    .run("--server.port=0","--spring.datasource.url="+pg.getJdbcUrl(),
                            "--spring.datasource.username="+pg.getUsername(),"--spring.datasource.password="+pg.getPassword(),
                            "--mapi.monitor.routes=Local,HEALTH,auto,"+origin+"/health,127.0.0.1","--mapi.monitor.tick=500");
                 var client=HttpClient.newHttpClient(); var pool=Executors.newFixedThreadPool(24)) {
                var db=app.getBean(JdbcTemplate.class);
                var uri=URI.create("http://127.0.0.1:"+app.getEnvironment().getRequiredProperty("local.server.port")+"/api/monitor");
                Callable<HttpResponse<String>> read=() -> client.send(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).build(),
                        HttpResponse.BodyHandlers.ofString());
                assertThat(read.call().body()).contains("\"state\":\"OK\"");

                var registry=app.getBean(Registry.class);
                long service=registry.register(new Registry.Project("상태","테스트","","","Local",origin,null));
                long endpoint=registry.add(service,new Registry.EndpointInput("/health","HEALTH"));
                app.getBean(Observer.class).check(endpoint,false);
                registry.schedule(endpoint,new Registry.Schedule(5));
                registry.settings(service,new Registry.Settings("ACTIVE",true));

                watch.gate=new CountDownLatch(1);
                try {
                    long start=System.nanoTime();
                    var all=pool.invokeAll(IntStream.range(0,24).mapToObj(i -> read).toList());
                    for (var one : all) assertThat(one.get().statusCode()).isEqualTo(200);
                    assertThat(Duration.ofNanos(System.nanoTime()-start)).isLessThan(Duration.ofSeconds(5));
                    assertThat(watch.waiting).hasValue(1);
                    // The import shares the only scheduler thread with the checks.
                    app.getBean(Incidents.class).importProbeEvents();
                    db.update("""
                            update provider_budget set blocked_until=null,finished_at=now()-interval '1 minute'
                            where provider like 'ops:%'
                            """);
                    db.update("update monitored_endpoint set due=now()-interval '1 second'");
                    long end=System.nanoTime()+Duration.ofSeconds(8).toNanos();
                    int checks=0;
                    while (checks==0 && System.nanoTime()<end) {
                        Thread.sleep(50);
                        checks=db.queryForObject("select count(*) from observation where automatic and run_state='COMPLETED'",Integer.class);
                    }
                    assertThat(checks).isPositive();
                    assertThat(watch.waiting).hasValue(1);
                } finally { watch.gate.countDown(); }
            }
        } finally { target.stop(0); }
    }
}
