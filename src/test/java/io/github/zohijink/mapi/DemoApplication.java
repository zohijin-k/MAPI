package io.github.zohijink.mapi;

import io.github.zohijink.mapi.client.MockTargets;
import org.springframework.boot.builder.SpringApplicationBuilder;

import static io.github.zohijink.mapi.TestDatabase.DB;

public class DemoApplication {
    public static void main(String[] args) {
        new SpringApplicationBuilder(MapiApplication.class, MockTargets.class).run(
                "--server.address=127.0.0.1", "--server.port=18080", "--mapi.timeout-ms=850",
                "--mapi.sample.url=", "--mapi.sample.ip=",
                "--spring.datasource.url=" + DB.getJdbcUrl(),
                "--spring.datasource.username=" + DB.getUsername(),
                "--spring.datasource.password=" + DB.getPassword());
    }
}
