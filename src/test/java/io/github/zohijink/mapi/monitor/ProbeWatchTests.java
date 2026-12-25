package io.github.zohijink.mapi.monitor;

import java.nio.file.*;
import java.time.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;
import static org.assertj.core.api.Assertions.assertThat;

class ProbeWatchTests {
    private static ProbeWatch read(ProbeWatch watch) {
        watch.refresh();
        return watch;
    }

    /** Holds every read, like a shared folder that stopped answering. */
    static class Stalling extends ProbeWatch {
        volatile CountDownLatch gate=new CountDownLatch(0);
        final AtomicInteger waiting=new AtomicInteger();
        Stalling(String directory) { super(directory); }

        @Override
        byte[] bytes(Path path) throws java.io.IOException {
            waiting.incrementAndGet();
            try { gate.await(); }
            catch (InterruptedException e) { throw new java.io.IOException(e); }
            finally { waiting.decrementAndGet(); }
            return super.bytes(path);
        }
    }

    static void heartbeat(Path dir, String state) throws Exception {
        Files.writeString(Files.createDirectories(dir.resolve("stepnav")).resolve("status.json"),
                "{\"at\":%d,\"state\":\"%s\",\"events\":[]}".formatted(Instant.now().getEpochSecond(),state));
    }

    @Test
    void aHangingReadKeepsTheLastResultAndOneThread(@TempDir Path dir) throws Exception {
        var watch=new Stalling(dir.toString());
        heartbeat(dir,"OK");
        assertThat(read(watch).statuses().getFirst().state()).isEqualTo(ProbeWatch.State.OK);
        watch.gate=new CountDownLatch(1);
        heartbeat(dir,"RESTARTING");
        long start=System.nanoTime();
        for (int i=0; i<50; i++)
            assertThat(read(watch).statuses().getFirst().state()).isEqualTo(ProbeWatch.State.OK);
        // The first caller waits half a second. The others must not add to it.
        assertThat(Duration.ofNanos(System.nanoTime()-start)).isBetween(Duration.ofMillis(400),Duration.ofSeconds(3));
        assertThat(watch.waiting).hasValue(1);
        // An old result must not pass for the current state.
        var saved=(Record)ReflectionTestUtils.getField(watch,"saved");
        var make=saved.getClass().getDeclaredConstructors()[0];
        make.setAccessible(true);
        ReflectionTestUtils.setField(watch,"saved",make.newInstance(Instant.now().getEpochSecond()-200,
                ReflectionTestUtils.getField(saved,"files")));
        assertThat(watch.statuses().getFirst().state()).isEqualTo(ProbeWatch.State.UNKNOWN);
        watch.gate.countDown();
        for (int i=0; i<100 && read(watch).statuses().getFirst().state()!=ProbeWatch.State.RESTARTING; i++) Thread.sleep(20);
        assertThat(watch.statuses().getFirst().state()).isEqualTo(ProbeWatch.State.RESTARTING);
        assertThat(watch.waiting).hasValue(0);
    }

    @Test
    void missingStaleAndUntrustedStatusesNeverLookHealthy(@TempDir Path dir) throws Exception {
        var watch = new ProbeWatch(dir.toString());
        var file = Files.createDirectory(dir.resolve("stepnav")).resolve("status.json");
        var template = """
                {"at":%d,"state":"OK","events":[{"at":1,"state":"RECOVERED"}]}
                """;
        Files.writeString(file,template.formatted(1));
        assertThat(read(watch).statuses()).allMatch(s -> s.state()==ProbeWatch.State.UNKNOWN);
        String now=template.formatted(Instant.now().getEpochSecond());
        Files.writeString(file,now);
        var status=read(watch).statuses().getFirst();
        assertThat(status.state()).isEqualTo(ProbeWatch.State.OK);
        assertThat(status.events().getFirst().state()).isEqualTo(ProbeWatch.State.RECOVERED);
        Files.writeString(file,now.replace("RECOVERED","untrusted"));
        assertThat(read(watch).statuses().getFirst().state()).isEqualTo(ProbeWatch.State.UNKNOWN);
    }

    @Test
    void savedFaultIsReportedOnlyWhenItIsRecentKnownAndFailed(@TempDir Path dir) throws Exception {
        var watch = new ProbeWatch(dir.toString());
        String gov24 = "http://127.0.0.1:18701";
        assertThat(read(watch).fault(gov24)).isEmpty();
        var file = Files.createDirectory(dir.resolve("stepnav")).resolve("gov24.json");
        long now = Instant.now().getEpochSecond();
        Files.writeString(file,"[%d.5, false, 0, \"CONFIG\"]".formatted(now-60));
        assertThat(read(watch).fault(gov24)).contains("CONFIG");
        assertThat(read(watch).fault("http://127.0.0.1:18702")).isEmpty();
        assertThat(read(watch).fault("http://127.0.0.1:18711")).isEmpty();
        assertThat(new ProbeWatch("").fault(gov24)).isEmpty();
        for (String saved : new String[]{
                "[%d, true, 90, \"OK\"]".formatted(now), "[%d, true, 90, \"CONFIG\"]".formatted(now),
                "[%d, false, 0, \"UNKNOWN\"]".formatted(now), "[%d, false, 0, \"key=private\"]".formatted(now),
                "[%d, false, 0, \"CONFIG\"]".formatted(now-4000), "[%d, false, 0, \"CONFIG\"]".formatted(now+600),
                "[%d, false, 0]".formatted(now), "{\"reason\":\"CONFIG\"}", "not json",
                "[%d, false, 0, \"CONFIG\"]".formatted(now)+" ".repeat(9000)}) {
            Files.writeString(file,saved);
            assertThat(read(watch).fault(gov24)).as(saved.strip()).isEmpty();
        }
        // Manual results stay valid for a day.
        var ksure = Files.createDirectory(dir.resolve("eaai")).resolve("ksure.json");
        Files.writeString(ksure,"[%d, false, 158, \"HTTP\"]".formatted(now-4000));
        assertThat(read(watch).fault("http://127.0.0.1:18713")).contains("HTTP");
        Files.writeString(ksure,"[%d, false, 158, \"HTTP\"]".formatted(now-90000));
        assertThat(read(watch).fault("http://127.0.0.1:18713")).isEmpty();
        var other = dir.resolve("other.json");
        Files.writeString(other,"[%d, false, 0, \"CONFIG\"]".formatted(now));
        Files.delete(file);
        Files.createSymbolicLink(file,other);
        assertThat(read(watch).fault(gov24)).isEmpty();
    }
}
