package io.github.zohijink.mapi.client;

import io.github.zohijink.mapi.dto.Parameters;
import java.net.URI;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class ProviderTests {
    private static final String FAKE = "testOnlyFakeCredential+/=";
    private static final Instant NOW = Instant.parse("2026-12-14T15:05:00Z");

    @Test
    void refusesPartialLiveConfigAndDoesNotExposeKeys() throws Exception {
        var empty = new TargetCatalog("", "");
        assertThat(empty.describe().targets()).isEmpty();
        for (String ip : new String[]{"", "127.0.0.1", "169.254.169.254", "10.0.0.1"}) {
            assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog("", "", "kma", ip, FAKE))
                    .withMessageNotContaining(FAKE);
        }
        for (String key : new String[]{null, "", FAKE + "%2B", FAKE + "&x=1"}) {
            assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog("", "", "tago", "1.1.1.1", key))
                    .withMessageNotContaining("testOnly");
        }
        assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog("", "", "other", "1.1.1.1", FAKE));
        var live = new TargetCatalog("", "", "kma", "1.1.1.1", FAKE);
        assertThat(live.describe().targets()).containsOnlyKeys("kma");
        assertThat(live.describe().toString()).doesNotContain("testOnly", "ServiceKey");
        assertThat(live.resolver().resolve("apis.data.go.kr")[0].getHostAddress()).isEqualTo("1.1.1.1");
        assertThat(live.containsCredential("ServiceKey = abc")).isTrue();
    }

    @Test
    void previousKoreanHourRollsBackDateAndAuthenticationIsWireOnly() {
        var kma = Provider.KMA;
        var plan = kma.plan(kma.endpoint, Parameters.EMPTY, NOW);
        assertThat(plan.url().toString()).contains("base_date=20261214", "base_time=2300", "dataType=JSON");
        assertThat(kma.authenticate(plan, FAKE).getRawQuery()).endsWith("&ServiceKey=testOnlyFakeCredential%2B%2F%3D");
        assertThat(plan.toString()).doesNotContain("testOnly", "ServiceKey");
        var wrong = kma.plan(URI.create("https://example.org/"), Parameters.EMPTY, NOW);
        assertThatIllegalStateException().isThrownBy(() -> kma.authenticate(wrong, FAKE)).withMessageNotContaining("testOnly");
        var tago = Provider.TAGO;
        var xml = tago.plan(tago.endpoint, new Parameters(2, 3, "xml"), NOW);
        assertThat(tago.authenticate(xml, FAKE).getRawQuery()).contains("_type=xml", "&serviceKey=");
    }

    @Test
    void parsesTwoRetryAfterFormsAndNeverEchoesBadHeaders() {
        assertThat(ExternalApiClient.retrySeconds("120", NOW)).isEqualTo(120);
        assertThat(ExternalApiClient.retrySeconds("Mon, 14 Dec 2026 15:05:10 GMT", NOW)).isEqualTo(10);
        assertThat(ExternalApiClient.retrySeconds("Mon, 14 Dec 2026 15:04:00 GMT", NOW)).isZero();
        assertThat(ExternalApiClient.retrySeconds("private-echo", NOW)).isEqualTo(60);
    }
}
