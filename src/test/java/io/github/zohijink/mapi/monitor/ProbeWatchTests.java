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

    @Test
    void savedFaultIsReportedOnlyWhenItIsRecentKnownAndFailed(@TempDir Path dir) throws Exception {
        var watch = new ProbeWatch(dir.toString());
        String gov24 = "http://127.0.0.1:18701";
        assertThat(watch.fault(gov24)).isEmpty();
        var file = Files.createDirectory(dir.resolve("stepnav")).resolve("gov24.json");
        long now = Instant.now().getEpochSecond();
        Files.writeString(file,"[%d.5, false, 0, \"CONFIG\"]".formatted(now-60));
        assertThat(watch.fault(gov24)).contains("CONFIG");
        assertThat(watch.fault("http://127.0.0.1:18702")).isEmpty();
        assertThat(watch.fault("http://127.0.0.1:18711")).isEmpty();
        assertThat(new ProbeWatch("").fault(gov24)).isEmpty();
        for (String saved : new String[]{
                "[%d, true, 90, \"OK\"]".formatted(now), "[%d, true, 90, \"CONFIG\"]".formatted(now),
                "[%d, false, 0, \"UNKNOWN\"]".formatted(now), "[%d, false, 0, \"key=private\"]".formatted(now),
                "[%d, false, 0, \"CONFIG\"]".formatted(now-4000), "[%d, false, 0, \"CONFIG\"]".formatted(now+600),
                "[%d, false, 0]".formatted(now), "{\"reason\":\"CONFIG\"}", "not json",
                "[%d, false, 0, \"CONFIG\"]".formatted(now)+" ".repeat(9000)}) {
            Files.writeString(file,saved);
            assertThat(watch.fault(gov24)).as(saved.strip()).isEmpty();
        }
        // Manual results stay valid for a day.
        var ksure = Files.createDirectory(dir.resolve("eaai")).resolve("ksure.json");
        Files.writeString(ksure,"[%d, false, 158, \"HTTP\"]".formatted(now-4000));
        assertThat(watch.fault("http://127.0.0.1:18713")).contains("HTTP");
        Files.writeString(ksure,"[%d, false, 158, \"HTTP\"]".formatted(now-90000));
        assertThat(watch.fault("http://127.0.0.1:18713")).isEmpty();
        var other = dir.resolve("other.json");
        Files.writeString(other,"[%d, false, 0, \"CONFIG\"]".formatted(now));
        Files.delete(file);
        Files.createSymbolicLink(file,other);
        assertThat(watch.fault(gov24)).isEmpty();
    }
}
