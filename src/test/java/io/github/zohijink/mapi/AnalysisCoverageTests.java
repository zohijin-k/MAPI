package io.github.zohijink.mapi;

import io.github.zohijink.mapi.analysis.ProviderAnalyzer;
import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.analysis.ResponseComparison;
import io.github.zohijink.mapi.client.Provider;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.dto.Observation;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;

class AnalysisCoverageTests {
    private final ResponseAnalyzer analyzer = new ResponseAnalyzer();
    private final ProviderAnalyzer providers = new ProviderAnalyzer(analyzer);

    private ExecutionResponse run(long id, String json) {
        var bytes = json.getBytes(UTF_8);
        var observation = new Observation(Map.of(), Map.of(), bytes.length, true,
                analyzer.analyze(bytes), "JSON", "coverage", "stations", null);
        return new ExecutionResponse(id, 1, "GET", null, null, 1, 200, true, null, observation);
    }

    @Test
    void identicalFieldsAndArrayTypesBeyondNodeLimitAreNotChangesInEitherDirection() {
        var shortRun = run(1, """
                {"readings":[1,"2"],"unit":"C"}
                """);
        var wideRun = run(2, """
                {"readings":[%s"2"],"unit":"C"}
                """.formatted("1,".repeat(130)));
        var result = ResponseComparison.compare(shortRun, wideRun);
        assertThat(result.coverage()).isEqualTo("PARTIAL");
        assertThat(result.changes()).isEmpty();
        assertThat(ResponseComparison.compare(wideRun, shortRun).changes()).isEmpty();
    }

    @Test
    void retainsDirectEvidenceOfChangesEvenWhenOtherFieldsAreMasked() {
        var before = run(1, """
                {"temperature":1}
                """);
        var after = run(2, """
                {"temperature":"1","humidity":2,"serviceKey":{"hidden":1}}
                """);
        var result = ResponseComparison.compare(before, after);
        assertThat(result.coverage()).isEqualTo("PARTIAL");
        assertThat(result.changes()).extracting(ResponseComparison.Change::kind)
                .containsExactlyInAnyOrder("ADDED", "TYPE");
        assertThat(ResponseComparison.compare(after, before).changes())
                .extracting(ResponseComparison.Change::kind).containsExactlyInAnyOrder("REMOVED", "TYPE");
        var maskedA = run(3, """
                {"[*]":1,"token":"x"}
                """);
        var maskedB = run(4, """
                {"[*]":"1","token":"y"}
                """);
        assertThat(ResponseComparison.compare(maskedA, maskedB).changes())
                .extracting(ResponseComparison.Change::kind).containsExactly("TYPE");
    }

    @Test
    void hiddenNamesAlwaysHideTheirSubtreesAndMarkPartialCoverage() {
        var xml = """
                <OpenAPI_ServiceResponse><cmmMsgHeader>
                  <returnAuthMsg><nodeid>private</nodeid></returnAuthMsg><returnReasonCode>30</returnReasonCode>
                </cmmMsgHeader></OpenAPI_ServiceResponse>
                """;
        var result = providers.inspect(Provider.TAGO, xml.getBytes(UTF_8));
        assertThat(result.code()).isEqualTo("30");
        assertThat(result.shape().truncated()).isTrue();
        assertThat(result.shape().toString()).contains("MASKED").doesNotContain("nodeid", "private");
        var generic = run(1, "{\"invalid\\u0000name\":{\"hidden\":1}}");
        assertThat(generic.toString()).contains("MASKED").doesNotContain("hidden");
    }

    @Test
    void malformedItemIsNotAnEmptyResultEvenWhenTotalIsZero() {
        var body = """
                {"response":{"header":{"resultCode":"00"},"body":{"pageNo":1,
                  "numOfRows":2,"totalCount":0,"items":{"item":"invalid"}}}}
                """;
        var result = providers.inspect(Provider.TAGO, body.getBytes(UTF_8));
        assertThat(result.failure()).isEqualTo("INVALID_PAGE");
        assertThat(result.page()).isNull();
    }
}
