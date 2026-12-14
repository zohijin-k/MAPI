package io.github.zohijink.mapi;

import io.github.zohijink.mapi.analysis.ProviderAnalyzer;
import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.Provider;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static org.assertj.core.api.Assertions.assertThat;

class ProviderAnalysisTests {
    private final ProviderAnalyzer analyzer = new ProviderAnalyzer(new ResponseAnalyzer());

    private ProviderAnalyzer.Analysis inspect(String body) {
        return analyzer.inspect(Provider.TAGO, body.getBytes(StandardCharsets.UTF_8));
    }

    @ParameterizedTest(name = "unsafe XML case {index}")
    @ValueSource(strings = {
            "<!DOCTYPE response SYSTEM 'file:///nonexistent'><response/>",
            "<!DOCTYPE r [<!ENTITY e 'private-data'>]><r>&e;</r>",
            "<!DOCTYPE r [<!ENTITY e SYSTEM 'file:///nonexistent'>]><r>&e;</r>",
            "<?xml-stylesheet href='local.xsl'?><r/>",
            "<r><x>1</x><x>2</x></r>", "<r>text<x/></r>", "<r>", "<r/><r/>"})
    void rejectsUnsafeOrAmbiguousXml(String input) {
        var result = inspect(input);
        assertThat(result.failure()).isEqualTo("INVALID_XML");
        assertThat(result.shape()).isNull();
    }

    @Test
    void boundsXmlAndJsonBeforeStorage() {
        assertThat(inspect("<r>".repeat(33) + "</r>".repeat(33)).failure()).isEqualTo("INVALID_XML");
        assertThat(inspect("<r>" + "<item/>".repeat(2048) + "</r>").failure()).isEqualTo("INVALID_XML");
        assertThat(inspect("<r>" + "x".repeat(8193) + "</r>").failure()).isEqualTo("INVALID_XML");
        assertThat(inspect(" ".repeat(65537)).failure()).isEqualTo("BODY_TOO_LARGE");
        assertThat(inspect("{\"x\":1,\"x\":2}").failure()).isEqualTo("INVALID_JSON");
        assertThat(inspect("{}{}").failure()).isEqualTo("INVALID_JSON");
        assertThat(inspect("[]").failure()).isEqualTo("INVALID_ENVELOPE");
    }

    @Test
    void sensitiveAndUnexpectedFieldsAndValuesCannotBecomeStructure() {
        for (String body : new String[]{
                "{\"privateEcho\":{\"nodeid\":\"private-data\"},\"serviceKey\":\"abc\"}",
                "<response attr='private-attr'><privateEcho><nodeid>private-data</nodeid></privateEcho></response>"}) {
            var result = inspect(body);
            assertThat(result.shape().truncated()).isTrue();
            assertThat(result.toString()).contains("MASKED").doesNotContain("private", "serviceKey", "nodeid");
        }
    }

    @Test
    void emptyIsNotMissingAndPageArithmeticDoesNotWrap() {
        String body = """
                {"response":{"header":{"resultCode":"00"},"body":{"items":%s,
                "pageNo":"1","numOfRows":2,"totalCount":%s}}}
                """;
        var empty = inspect(body.formatted("\"\"", "0"));
        assertThat(empty.failure()).isNull();
        assertThat(empty.page().pages()).isZero();
        assertThat(empty.page().hasNext()).isFalse();
        for (String bad : new String[]{"null", "-1", "1.1", "\"abc\"", "1", "1000000000000"}) {
            assertThat(inspect(body.formatted("[]", bad)).failure()).isEqualTo("INVALID_PAGE");
        }
        var huge = inspect(body.formatted("[{},{}]", "999999999999"));
        assertThat(huge.page().pages()).isEqualTo(500000000000L);
    }
}
