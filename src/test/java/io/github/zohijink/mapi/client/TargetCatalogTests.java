package io.github.zohijink.mapi.client;

import java.net.UnknownHostException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.*;

class TargetCatalogTests {
    @ParameterizedTest
    @ValueSource(strings = {"http://example.org", "https://localhost", "https://127.0.0.1",
            "https://u:p@example.org", "https://example.org:8443", "https://example.org?q=secret",
            "https://example.org/#fragment", "https://example.local", "https://[::1]"})
    void rejectsNonFixedDestinations(String url) {
        assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog(url, "1.1.1.1"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254",
            "100.64.0.1", "0.0.0.0", "224.0.0.1", "127.1", "localhost", "::1", "", "999.0.0.1"})
    void rejectsLocalOrMalformedPins(String ip) {
        assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog("https://example.org", ip));
    }

    @Test
    void resolvesOnlyConfiguredMappingWithoutMakingARequest() throws Exception {
        var catalog = new TargetCatalog("https://example.org/test", "1.1.1.1");
        assertThat(catalog.lookup("other")).isNull();
        assertThat(catalog.lookup("sample").getPath()).isEqualTo("/test");
        assertThat(catalog.resolver().resolve("example.org")[0].getHostAddress()).isEqualTo("1.1.1.1");
        assertThatThrownBy(() -> catalog.resolver().resolve("unknown.test"))
                .isInstanceOf(UnknownHostException.class);
    }
}
