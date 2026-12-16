package io.github.zohijink.mapi;

import io.github.zohijink.mapi.client.MockTargets;
import org.springframework.boot.builder.SpringApplicationBuilder;

import static io.github.zohijink.mapi.TestDatabase.DB;

public class DemoApplication {
    public static void main(String[] args) {
        int port = Integer.parseInt(System.getenv().getOrDefault("MAPI_DEMO_PORT","18083"));
        String fixture = "http://127.0.0.1:18191/";
        String routes = "Mock,HEALTH,manual,http://127.0.0.1:" + port + "/api/health,127.0.0.1";
        if ("true".equals(System.getenv("MAPI_BROWSER_TEST"))) {
            routes += ";Local,JSON,auto," + fixture + "sample,127.0.0.1"
                    + ";Local,JSON,manual," + fixture + "error,127.0.0.1";
        }
        new SpringApplicationBuilder(MapiApplication.class, MockTargets.class).run(
                "--server.address=127.0.0.1", "--server.port=" + port, "--mapi.monitor.routes=" + routes, "--mapi.timeout-ms=850",
                "--mapi.sample.url=", "--mapi.sample.ip=", "--mapi.live.provider=", "--mapi.live.ip=",
                "--spring.datasource.url=" + DB.getJdbcUrl(),
                "--spring.datasource.username=" + DB.getUsername(),
                "--spring.datasource.password=" + DB.getPassword());
    }
}
