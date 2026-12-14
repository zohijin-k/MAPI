package io.github.zohijink.mapi.analysis;

import io.github.zohijink.mapi.dto.ExecutionResponse;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

public record ResponseComparison(ExecutionResponse before, ExecutionResponse after,
                                 Long durationDeltaMs, Integer bytesDelta, String coverage,
                                 List<Change> changes) {
    private static final JsonMapper JSON = new JsonMapper();

    public record Change(String path, String kind, Set<String> before, Set<String> after) {}

    public static ResponseComparison compare(ExecutionResponse a, ExecutionResponse b) {
        if (a.apiId() != b.apiId() || a.id() == b.id()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose two runs of the same API");
        }
        var left = a.observation();
        var right = b.observation();
        String coverage = "COMPLETE";
        List<Change> changes = new ArrayList<>();
        if (left.shape() == null || right.shape() == null) {
            coverage = "UNAVAILABLE";
        } else {
            if (left.shape().truncated() || right.shape().truncated()) coverage = "PARTIAL";
            var first = types(left.shape());
            var second = types(right.shape());
            var paths = new TreeSet<>(first.keySet());
            paths.addAll(second.keySet());
            for (String path : paths) {
                var oldTypes = first.getOrDefault(path, Set.of());
                var newTypes = second.getOrDefault(path, Set.of());
                if (!oldTypes.equals(newTypes)) {
                    String kind = oldTypes.isEmpty() ? "ADDED" : newTypes.isEmpty() ? "REMOVED" : "TYPE";
                    changes.add(new Change(path, kind, oldTypes, newTypes));
                }
            }
        }
        Integer delta = left.bodyComplete() && right.bodyComplete() ? right.bytesRead() - left.bytesRead() : null;
        return new ResponseComparison(a, b, b.durationMs() - a.durationMs(), delta, coverage, changes);
    }

    // Array order and repetition are data changes. Merge types seen at every wildcard path.
    private static Map<String, Set<String>> types(ResponseAnalyzer.Shape shape) {
        Map<String, Set<String>> result = new TreeMap<>();
        List<String> paths = new ArrayList<>();
        for (var node : shape.nodes()) {
            String path = "$";
            if (node.parent() != null) {
                String parent = paths.get(node.parent());
                if (parent == null || (node.field() == null && node.index() == null)) path = null;
                else path = parent + (node.index() != null ? "[*]" : "[" + JSON.writeValueAsString(node.field()) + "]");
            }
            paths.add(path);
            if (path != null) result.computeIfAbsent(path, key -> new TreeSet<>()).add(node.type());
        }
        return result;
    }
}
