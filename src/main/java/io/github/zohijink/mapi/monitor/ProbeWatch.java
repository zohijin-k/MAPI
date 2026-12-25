package io.github.zohijink.mapi.monitor;

import java.io.IOException;
import java.nio.file.*;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ProbeWatch {
    public enum State { STARTING, OK, SUSPECT, SHARED, PAUSED, BLOCKED, RESTARTING, RECOVERED, FAILED, COOLDOWN, UNKNOWN }
    public record Event(long at, State state) {}
    public record Status(String name, State state, long at, List<Event> events) {}
    private static final List<String> PROBES = List.of("stepnav","eaai");
    private final Path root;
    private static final JsonMapper JSON = new JsonMapper();
    // Fixed names. Nothing in a request or a file chooses the path to read.
    private static final Map<String,String> SOURCES = Map.of(
            "http://127.0.0.1:18701","stepnav/gov24","http://127.0.0.1:18702","stepnav/central",
            "http://127.0.0.1:18703","stepnav/local","http://127.0.0.1:18704","stepnav/youth",
            "http://127.0.0.1:18711","eaai/customs","http://127.0.0.1:18712","eaai/comtrade",
            "http://127.0.0.1:18713","eaai/ksure","http://127.0.0.1:18714","eaai/recommend",
            "http://127.0.0.1:18715","eaai/product");
    // EAAI has no schedule. Its result stays current as long as a manual check does.
    private static final int MANUAL_SECONDS = 24*60*60;
    // Longer than this without a heartbeat or a finished read means unknown.
    private static final int FRESH_SECONDS = 150;
    private static final Duration PATIENCE = Duration.ofMillis(500);

    // These files come through a folder shared with the Mac, where a read can hang for
    // minutes. Only one background thread touches them. Everyone else uses its last result.
    private record Saved(long at, Map<String,byte[]> files) {}
    private volatile Saved saved = new Saved(0,Map.of());
    private FutureTask<Void> reading;
    private long started;

    public ProbeWatch(@Value("${mapi.watch.dir:}") String directory) {
        root=directory.isBlank() ? null : Path.of(directory);
    }

    /** Read the files again, but never wait long. Call it before taking a database connection. */
    public void refresh() {
        if (root==null) return;
        FutureTask<Void> task;
        long left;
        synchronized (this) {
            if (reading==null || reading.isDone()) {
                reading=new FutureTask<>(this::readAll,null);
                started=System.nanoTime();
                Thread.ofPlatform().daemon().name("probe-watch").start(reading);
            }
            task=reading;
            // While a read hangs, only the first callers wait for it.
            left=PATIENCE.toNanos()-(System.nanoTime()-started);
        }
        try { task.get(Math.max(0,left),TimeUnit.NANOSECONDS); }
        catch (TimeoutException | ExecutionException unavailable) { /* keep the last result */ }
        catch (InterruptedException stopping) { Thread.currentThread().interrupt(); }
    }

    private void readAll() {
        long at=Instant.now().getEpochSecond();
        var files=new HashMap<String,byte[]>();
        var names=new ArrayList<>(SOURCES.values());
        for (String probe : PROBES) names.add(probe+"/status");
        for (String name : names) {
            try { files.put(name,bytes(root.resolve(name+".json"))); }
            catch (IOException | RuntimeException unavailable) { /* a missing file has no result */ }
        }
        saved=new Saved(at,files);
    }

    private byte[] file(String name) throws IOException {
        var last=saved;
        var bytes=last.files().get(name);
        if (bytes==null || Instant.now().getEpochSecond()-last.at()>FRESH_SECONDS) throw new IOException();
        return bytes;
    }

    List<Status> statuses() {
        if (root==null) return List.of();
        return PROBES.stream().map(this::read).toList();
    }

    // Why the companion's last source lookup failed, read from its saved result.
    // This explains a failure that a health check already found. It never decides one.
    Optional<String> fault(String origin) {
        String name=SOURCES.get(origin);
        if (root==null || name==null) return Optional.empty();
        try {
            var saved=JSON.readTree(file(name));
            if (!saved.isArray() || saved.size()!=4 || !saved.get(0).isNumber()
                    || !saved.get(1).isBoolean() || !saved.get(3).isString()) return Optional.empty();
            double age=System.currentTimeMillis()/1000.0-saved.get(0).asDouble();
            String reason=saved.get(3).asString();
            if (saved.get(1).asBoolean() || !(age>=-5 && age<=(name.startsWith("eaai/") ? MANUAL_SECONDS : SourceResult.FRESH_SECONDS))
                    || !SourceResult.REASONS.contains(reason) || Set.of("OK","STALE","UNKNOWN").contains(reason))
                return Optional.empty();
            return Optional.of(reason);
        } catch (IOException | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    // Whether the companion's saved result can be read without asking the provider first.
    // It keeps retrying a connection that failed, so that one isn't settled yet.
    boolean settled(String origin) {
        String name=SOURCES.get(origin);
        if (root==null || name==null) return false;
        try {
            var saved=JSON.readTree(file(name));
            double age=System.currentTimeMillis()/1000.0-saved.required(0).asDouble();
            return age>=-5 && age<SourceResult.FRESH_SECONDS-60
                    && (saved.required(1).asBoolean() || !Set.of("NETWORK","UNKNOWN").contains(saved.required(3).asString()));
        } catch (IOException | RuntimeException unavailable) {
            return false;
        }
    }

    // Sidecar files are untrusted. Never return arbitrary file contents to the browser.
    private Status read(String name) {
        long now=Instant.now().getEpochSecond();
        try {
            var node=JSON.readTree(file(name+"/status"));
            long at=node.required("at").asLong();
            var events=new ArrayList<Event>();
            for (var item:node.required("events")) {
                long date=item.required("at").asLong();
                if (date>0 && date<=now && events.size()<20)
                    events.add(new Event(date,State.valueOf(item.required("state").asString())));
            }
            var state=State.valueOf(node.required("state").asString());
            return new Status(name,at>now || now-at>FRESH_SECONDS ? State.UNKNOWN : state,at,List.copyOf(events));
        } catch (IOException | RuntimeException unavailable) {
            // A missing heartbeat must never prevent access to the monitor.
        }
        return new Status(name,State.UNKNOWN,0,List.of());
    }

    byte[] bytes(Path path) throws IOException {
        if (Files.isSymbolicLink(path.getParent()) || !Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS))
            throw new IOException();
        try (var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
            var bytes=input.readNBytes(8193);
            if (bytes.length>8192) throw new IOException();
            return bytes;
        }
    }
}
