package io.github.zohijink.mapi.analysis;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.regex.Pattern;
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

    public record Node(Integer parent, String field, Integer index, String type, Integer length) {
        public Node {
            if (field != null && SENSITIVE.matcher(field).find()) field = null;
        }
    }
    public record Shape(List<Node> nodes, boolean truncated) {}

    private static final Pattern SENSITIVE = Pattern.compile(
            "(?i)key|token|secret|password|passwd|auth|cookie|credential|signature|session|@|[a-z0-9_-]{32,}");

    public record Analysis(Shape shape, String format, boolean applicationError) {}

    JsonNode readJson(byte[] body) { return mapper.readTree(body); }

    Shape providerShape(JsonNode root) { return shape(root, true); }

    private Shape shape(JsonNode root, boolean provider) {
        List<Node> nodes = new ArrayList<>();
        boolean complete = visit(root, null, null, null, 0, nodes, provider);
        return new Shape(List.copyOf(nodes), !complete);
    }

    public Analysis inspect(byte[] body, boolean checkDemoCode) {
        try {
            JsonNode root = mapper.readTree(body);
            if (root != null && !root.isMissingNode()) {
                var code = root.at("/response/header/resultCode");
                boolean error = checkDemoCode && code.isString() && !"00".equals(code.asString());
                return new Analysis(shape(root, false), "JSON", error);
            }
        } catch (JacksonException ignored) {
            // Classify only. Never parse XML, resolve entities, or expose a parser message.
        }
        String prefix = new String(body, 0, Math.min(512, body.length), StandardCharsets.UTF_8)
                .replace("\uFEFF", "").stripLeading();
        boolean xml = prefix.startsWith("<?xml") || prefix.startsWith("<!DOCTYPE")
                || (prefix.matches("(?s)<[\\p{L}_].*") && !prefix.matches("(?is)<html\\b.*"));
        return new Analysis(null, xml ? "XML_LIKE" : "OTHER", false);
    }

    public Shape analyze(byte[] body) {
        return inspect(body, false).shape();
    }

    // Parent numbers refer to positions in this one observation, including the root at 0.
    private boolean visit(JsonNode value, Integer parent, String field, Integer index,
                          int depth, List<Node> nodes, boolean provider) {
        if (nodes.size() == MAX_NODES || depth > MAX_DEPTH) return false;
        if (field != null && (provider ? !ProviderAnalyzer.FIELDS.contains(field) : SENSITIVE.matcher(field).find())) {
            nodes.add(new Node(parent, null, null, "MASKED", null));
            return false;
        }
        boolean complete = true;
        if (field != null && (field.length() > 64 || field.matches("(?s).*[\\p{Cc}\\p{Cs}].*"))) {
            field = null;
            complete = false;
        }
        int position = nodes.size();
        nodes.add(new Node(parent, field, index, value.getNodeType().name(), value.isArray() ? value.size() : null));
        if (value.isObject()) {
            for (var entry : value.properties()) {
                complete &= visit(entry.getValue(), position, entry.getKey(), null, depth + 1, nodes, provider);
                if (nodes.size() == MAX_NODES && !complete) break;
            }
        } else if (value.isArray()) {
            for (int i = 0; i < value.size(); i++) {
                complete &= visit(value.get(i), position, null, i, depth + 1, nodes, provider);
                if (nodes.size() == MAX_NODES && !complete) break;
            }
        }
        return complete;
    }
}
