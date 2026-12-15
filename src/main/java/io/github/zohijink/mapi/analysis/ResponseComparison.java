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
        var diff = compareShapes(left.shape(), right.shape());
        Integer delta = left.bodyComplete() && right.bodyComplete() ? right.bytesRead() - left.bytesRead() : null;
        return new ResponseComparison(a, b, b.durationMs() - a.durationMs(), delta, diff.coverage(), diff.changes());
    }

    public record Difference(String coverage, List<Change> changes) {}

    public static Difference compareShapes(ResponseAnalyzer.Shape left, ResponseAnalyzer.Shape right) {
        String coverage = "COMPLETE";
        List<Change> changes = new ArrayList<>();
        if (left == null || right == null) {
            coverage = "UNAVAILABLE";
        } else {
            if (left.truncated() || right.truncated()) coverage = "PARTIAL";
            Set<String> arrayPaths = new HashSet<>();
            var first = types(left, arrayPaths);
            var second = types(right, arrayPaths);
            var paths = new TreeSet<>(first.keySet());
            paths.addAll(second.keySet());
            for (String path : paths) {
                var oldTypes = first.getOrDefault(path, Set.of());
                var newTypes = second.getOrDefault(path, Set.of());
                // A missing path or array member type may be beyond the observation limit.
                // Only a complete side can establish absence. A single non-array path
                // observed on both sides still has an unambiguous type.
                boolean added = !left.truncated() && !oldTypes.containsAll(newTypes);
                boolean removed = !right.truncated() && !newTypes.containsAll(oldTypes);
                boolean direct = !arrayPaths.contains(path) && !oldTypes.isEmpty() && !newTypes.isEmpty()
                        && !oldTypes.equals(newTypes);
                if (added || removed || direct) {
                    String kind = oldTypes.isEmpty() ? "ADDED" : newTypes.isEmpty() ? "REMOVED" : "TYPE";
                    changes.add(new Change(path, kind, oldTypes, newTypes));
                }
            }
        }
        return new Difference(coverage, changes);
    }

    // Array order and repetition are data changes. Merge types seen at every wildcard path.
    private static Map<String, Set<String>> types(ResponseAnalyzer.Shape shape, Set<String> arrayPaths) {
        Map<String, Set<String>> result = new TreeMap<>();
        List<String> paths = new ArrayList<>();
        for (var node : shape.nodes()) {
            String path = "$";
            if (node.parent() != null) {
                String parent = paths.get(node.parent());
                if (parent == null || (node.field() == null && node.index() == null)) path = null;
                else {
                    path = parent + (node.index() != null ? "[*]" : "[" + JSON.writeValueAsString(node.field()) + "]");
                    if (node.index() != null || arrayPaths.contains(parent)) arrayPaths.add(path);
                }
            }
            paths.add(path);
            if (path != null) result.computeIfAbsent(path, key -> new TreeSet<>()).add(node.type());
        }
        return result;
    }
}
