package io.github.zohijink.mapi;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

class ResponseAnalyzerTests {
    private final ResponseAnalyzer analyzer = new ResponseAnalyzer();

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "{", "{}[]", "{\"a\":1,\"a\":2}"})
    void malformedOrAmbiguous(String value) {
        assertThat(parse(value)).isNull();
    }

    @Test
    void boundsStorageAndParsingIndependently() {
        var wide = parse("[" + "0,".repeat(200) + "0]");
        assertThat(wide.truncated()).isTrue();
        assertThat(wide.nodes()).hasSize(128);
        var deep = parse("[".repeat(12) + "]".repeat(12));
        assertThat(deep.truncated()).isTrue();
        assertThat(deep.nodes()).hasSize(9);
        assertThat(parse("[".repeat(70) + "]".repeat(70))).isNull();
        var longKey = parse("{\"" + "a".repeat(65) + "\":1}");
        assertThat(longKey.nodes().get(1).field()).isNull();
        assertThat(longKey.truncated()).isTrue();
        assertThat(parse("{\"\\u0000\":1}").truncated()).isTrue();
        assertThat(parse("null").nodes().getFirst().type()).isEqualTo("NULL");
    }

    private ResponseAnalyzer.Shape parse(String json) {
        return analyzer.analyze(json.getBytes(StandardCharsets.UTF_8));
    }
}
