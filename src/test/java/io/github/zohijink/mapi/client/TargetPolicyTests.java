package io.github.zohijink.mapi.client;

import java.net.UnknownHostException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.*;

class TargetPolicyTests {
    @Test
    void rejectsAmbiguousAuthorityAndPlatformAddress() {
        assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog("https://example.org:/", "1.1.1.1"));
        assertThatIllegalArgumentException().isThrownBy(() -> new TargetCatalog("https://example.org/", "168.63.129.16"));
    }

    @Test
    void repeatedLookupsUseOnlyThePinnedAddress() throws Exception {
        var resolver = new TargetCatalog("https://example.org/approved", "1.1.1.1").resolver();
        for (int i = 0; i < 3; i++) {
            var addresses = resolver.resolve("example.org");
            assertThat(addresses).hasSize(1);
            assertThat(addresses[0].getHostAddress()).isEqualTo("1.1.1.1");
        }
        assertThatThrownBy(() -> resolver.resolve("other.example.org")).isInstanceOf(UnknownHostException.class);
    }
}
