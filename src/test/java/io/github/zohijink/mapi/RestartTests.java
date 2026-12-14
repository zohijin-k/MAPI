package io.github.zohijink.mapi;

import io.github.zohijink.mapi.client.MockTargets;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

import static io.github.zohijink.mapi.TestDatabase.DB;
import static org.assertj.core.api.Assertions.assertThat;

class RestartTests {
    @Test
    void sameDatabaseSurvivesNewServerAndTargetRemoval() throws Exception {
        long apiId;
        JsonNode row;
        try (var app = start(MapiApplication.class, MockTargets.class)) {
            var http = connect(app);
            apiId = http.register("ok");
            row = http.execute(apiId);
            assertThat(row.get("success").asBoolean()).isTrue();
        }
        try (var app = start(MapiApplication.class)) {
            var http = connect(app);
            assertThat(http.get("apis/" + apiId, 200).get("target").asString()).isEqualTo("ok");
            assertThat(http.get("executions/" + row.get("id").asLong(), 200)).isEqualTo(row);
            http.request("apis/" + apiId + "/executions", "", 422);
            http.request("apis", """
                    {"name":"default","method":"GET","target":"sample"}
                    """, 400);
            assertThat(http.get("apis/" + apiId + "/executions", 200).size()).isEqualTo(1);
        }
    }

    private ConfigurableApplicationContext start(Class<?>... sources) {
        return new SpringApplicationBuilder(sources).run("--server.port=0",
                "--spring.datasource.url=" + DB.getJdbcUrl(),
                "--spring.datasource.username=" + DB.getUsername(),
                "--spring.datasource.password=" + DB.getPassword(),
                "--mapi.sample.url=", "--mapi.sample.ip=");
    }

    private ApiHttp connect(ConfigurableApplicationContext app) {
        return new ApiHttp(app.getEnvironment().getRequiredProperty("local.server.port", Integer.class));
    }
}
