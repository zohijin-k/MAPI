package io.github.zohijink.mapi;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;

record ApiHttp(int port) {
    private static final HttpClient CLIENT = HttpClient.newHttpClient();
    private static final JsonMapper JSON = new JsonMapper();

    JsonNode get(String path, int status) throws Exception {
        return request(path, null, status);
    }

    JsonNode request(String path, String body, int status) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/" + path))
                .timeout(Duration.ofSeconds(10));
        if (body != null) {
            builder.header("Content-Type", "application/json").header("Authorization", "Bearer incoming-secret")
                    .header("Cookie", "session=incoming-secret").POST(HttpRequest.BodyPublishers.ofString(body));
        }
        var response = CLIENT.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as("%s %s", path, response.body()).isEqualTo(status);
        return JSON.readTree(response.body());
    }

    long register(String target) throws Exception {
        return request("apis", """
                {"name":"테스트","method":"GET","target":"%s"}
                """.formatted(target), 201).get("id").asLong();
    }

    JsonNode execute(long id) throws Exception {
        return request("apis/" + id + "/executions", "", 201);
    }
}
