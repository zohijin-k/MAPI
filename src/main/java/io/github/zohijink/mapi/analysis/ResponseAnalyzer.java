package io.github.zohijink.mapi.analysis;

import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ResponseAnalyzer {
    private static final int MAX_NODES = 128;
    private static final int MAX_DEPTH = 8;
    private final JsonMapper mapper = JsonMapper.builder(JsonFactory.builder()
            .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(64).build()).build())
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
            .build();

    public record Node(Integer parent, String field, Integer index, String type) {}
    public record Shape(List<Node> nodes, boolean truncated) {}

    public Shape analyze(byte[] body) {
        try {
            JsonNode root = mapper.readTree(body);
            if (root == null || root.isMissingNode()) return null;
            List<Node> nodes = new ArrayList<>();
            boolean complete = visit(root, null, null, null, 0, nodes);
            return new Shape(List.copyOf(nodes), !complete);
        } catch (JacksonException e) {
            return null;
        }
    }

    // Parent numbers refer to positions in this one observation, including the root at 0.
    private boolean visit(JsonNode value, Integer parent, String field, Integer index,
                          int depth, List<Node> nodes) {
        if (nodes.size() == MAX_NODES || depth > MAX_DEPTH) return false;
        boolean complete = true;
        if (field != null && (field.length() > 64 || field.matches("(?s).*[\\p{Cc}\\p{Cs}].*"))) {
            field = null;
            complete = false;
        }
        int position = nodes.size();
        nodes.add(new Node(parent, field, index, value.getNodeType().name()));
        if (value.isObject()) {
            for (var entry : value.properties()) {
                complete &= visit(entry.getValue(), position, entry.getKey(), null, depth + 1, nodes);
                if (nodes.size() == MAX_NODES && !complete) break;
            }
        } else if (value.isArray()) {
            for (int i = 0; i < value.size(); i++) {
                complete &= visit(value.get(i), position, null, i, depth + 1, nodes);
                if (nodes.size() == MAX_NODES && !complete) break;
            }
        }
        return complete;
    }
}
