package io.github.zohijink.mapi;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.analysis.ResponseComparison;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.dto.Observation;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ComparisonTests {
    private final ResponseAnalyzer analyzer = new ResponseAnalyzer();

    private ExecutionResponse run(long id, String json) {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        var observation = new Observation(Map.of(), Map.of(), bytes.length, true,
                analyzer.analyze(bytes), "JSON", "test", "ok", null);
        return new ExecutionResponse(id, 1, "GET", null, null, 1, 200, true, null, observation);
    }

    @Test
    void ignoresValueAndArrayOrderButDistinguishesLiteralKeys() {
        var a = run(1, "{\"a.b\":[2,null],\"a\":{\"b\":3}}");
        var b = run(2, "{\"a\":{\"b\":4},\"a.b\":[null,9,9]}");
        assertThat(ResponseComparison.compare(a,b).changes()).isEmpty();
        assertThat(b.observation().shape().nodes().get(3).length()).isEqualTo(3);
        var c = run(3, "{\"a\":{\"b\":true},\"a.b\":[null,9]}");
        assertThat(ResponseComparison.compare(a,c).changes()).singleElement()
                .satisfies(change -> assertThat(change.path()).isEqualTo("$[\"a\"][\"b\"]"));
    }

    @Test
    void masksSensitiveSubtreesAndReportsIncompleteCoverage() {
        var a = run(1, "{\"access_token\":{\"hidden\":1},\"serviceKey\":\"secret\"}");
        assertThat(a.toString()).doesNotContain("token", "hidden", "serviceKey", "secret");
        assertThat(ResponseComparison.compare(a,run(2,"{}")).coverage()).isEqualTo("PARTIAL");
        assertThat(ResponseComparison.compare(a,run(3,"<xml/>")).coverage()).isEqualTo("UNAVAILABLE");
    }

    @Test
    void identifiesXmlWithoutResolvingExternalEntities() {
        var analysis = analyzer.inspect("<!DOCTYPE x [<!ENTITY a SYSTEM 'urn:test'>]><x>&a;</x>".getBytes(StandardCharsets.UTF_8),false);
        assertThat(analysis.format()).isEqualTo("XML_LIKE");
        assertThat(analysis.shape()).isNull();
    }
}
