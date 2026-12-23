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

    public ProbeWatch(@Value("${mapi.watch.dir:}") String directory) {
        root=directory.isBlank() ? null : Path.of(directory);
    }

    List<Status> statuses() {
        if (root==null) return List.of();
        return List.of(read("stepnav"),read("eaai"));
    }

    // Sidecar files are untrusted. Never return arbitrary file contents to the browser.
    private Status read(String name) {
        long now=Instant.now().getEpochSecond();
        Path path=root.resolve(name).resolve("status.json");
        try {
            if (!Files.isSymbolicLink(path.getParent()) && Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)) {
                try (var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
                    var bytes=input.readNBytes(8193);
                    if (bytes.length>8192) throw new IOException();
                    var node=JSON.readTree(bytes);
                    long at=node.required("at").asLong();
                    var events=new ArrayList<Event>();
                    for (var item:node.required("events")) {
                        long date=item.required("at").asLong();
                        if (date>0 && date<=now && events.size()<20)
                            events.add(new Event(date,State.valueOf(item.required("state").asString())));
                    }
                    var state=State.valueOf(node.required("state").asString());
                    return new Status(name,at>now || now-at>150 ? State.UNKNOWN : state,at,List.copyOf(events));
                }
            }
        } catch (IOException | RuntimeException unavailable) {
            // A missing heartbeat must never prevent access to the monitor.
        }
        return new Status(name,State.UNKNOWN,0,List.of());
    }
}
