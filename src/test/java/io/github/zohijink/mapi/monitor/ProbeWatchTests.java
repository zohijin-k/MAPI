package io.github.zohijink.mapi.monitor;

import java.nio.file.*;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.assertj.core.api.Assertions.assertThat;

class ProbeWatchTests {
    @Test
    void missingStaleAndUntrustedStatusesNeverLookHealthy(@TempDir Path dir) throws Exception {
        var watch = new ProbeWatch(dir.toString());
        var file = Files.createDirectory(dir.resolve("stepnav")).resolve("status.json");
        var template = """
                {"at":%d,"state":"OK","events":[{"at":1,"state":"RECOVERED"}]}
                """;
        Files.writeString(file,template.formatted(1));
        assertThat(watch.statuses()).allMatch(s -> s.state()==ProbeWatch.State.UNKNOWN);
        String now=template.formatted(Instant.now().getEpochSecond());
        Files.writeString(file,now);
        var status=watch.statuses().getFirst();
        assertThat(status.state()).isEqualTo(ProbeWatch.State.OK);
        assertThat(status.events().getFirst().state()).isEqualTo(ProbeWatch.State.RECOVERED);
        Files.writeString(file,now.replace("RECOVERED","untrusted"));
        assertThat(watch.statuses().getFirst().state()).isEqualTo(ProbeWatch.State.UNKNOWN);
    }
}
