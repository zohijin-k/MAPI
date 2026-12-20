package io.github.zohijink.mapi.client;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class CheckRoutesTests {
    private static final String LOCAL = "Local,HEALTH,auto,http://127.0.0.1:8080/api/health,127.0.0.1";
    @Test void ignoresCommentsAndBlankLines() {
        assertThat(CheckRoutes.check(List.of("# test", "", LOCAL))).isEqualTo(1);
    }
    @Test void countsPhysicalLinesAndHidesInput() {
        for (String value : List.of(LOCAL, "invalid-private-data", LOCAL+";"+LOCAL, LOCAL+",10,0")) {
            assertThatThrownBy(() -> CheckRoutes.check(List.of("# test", LOCAL, "", value)))
                .hasMessageContaining("line 4").hasMessageNotContaining(value);
        }
    }
}
