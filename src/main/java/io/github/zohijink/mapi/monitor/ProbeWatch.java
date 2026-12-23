package io.github.zohijink.mapi.monitor;

import java.io.IOException;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ProbeWatch {
    public enum State { STARTING, OK, SUSPECT, SHARED, PAUSED, BLOCKED, RESTARTING, RECOVERED, FAILED, COOLDOWN, UNKNOWN }
    public record Event(long at, State state) {}
    public record Status(String name, State state, long at, List<Event> events) {}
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

    public ProbeWatch(@Value("${mapi.watch.dir:}") String directory) {
        root=directory.isBlank() ? null : Path.of(directory);
    }

    List<Status> statuses() {
        if (root==null) return List.of();
        return List.of(read("stepnav"),read("eaai"));
    }

    // Why the companion's last source lookup failed, read from its saved result.
    // This explains a failure that a health check already found. It never decides one.
    Optional<String> fault(String origin) {
        String name=SOURCES.get(origin);
        if (root==null || name==null) return Optional.empty();
        try {
            var saved=JSON.readTree(bytes(root.resolve(name+".json")));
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

    // Sidecar files are untrusted. Never return arbitrary file contents to the browser.
    private Status read(String name) {
        long now=Instant.now().getEpochSecond();
        try {
            var node=JSON.readTree(bytes(root.resolve(name).resolve("status.json")));
            long at=node.required("at").asLong();
            var events=new ArrayList<Event>();
            for (var item:node.required("events")) {
                long date=item.required("at").asLong();
                if (date>0 && date<=now && events.size()<20)
                    events.add(new Event(date,State.valueOf(item.required("state").asString())));
            }
            var state=State.valueOf(node.required("state").asString());
            return new Status(name,at>now || now-at>150 ? State.UNKNOWN : state,at,List.copyOf(events));
        } catch (IOException | RuntimeException unavailable) {
            // A missing heartbeat must never prevent access to the monitor.
        }
        return new Status(name,State.UNKNOWN,0,List.of());
    }

    private static byte[] bytes(Path path) throws IOException {
        if (Files.isSymbolicLink(path.getParent()) || !Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS))
            throw new IOException();
        try (var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
            var bytes=input.readNBytes(8193);
            if (bytes.length>8192) throw new IOException();
            return bytes;
        }
    }
}
