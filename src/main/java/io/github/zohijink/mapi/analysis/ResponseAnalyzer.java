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
import tools.jackson.databind.node.JsonNodeFactory;
import java.util.Set;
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
        boolean complete = visit(root, null, null, null, 0, nodes, provider ? ProviderAnalyzer.FIELDS : null);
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

    // Operations discard values and arbitrary object keys, including dynamic identifiers.
    private static final java.util.Set<String> PUBLIC_FIELDS = java.util.Set.of(
            "status","service","version","uptime_seconds","environment","dataset","demo","storage",
            "profileStorage","generatedAI","programs","schools","dataVersion","updatedAt","notice",
            "error","code","message","time","timestamp","data","items","total","count","ok",
            "apps","id","scope","label","task","platforms","memory","minGb","recommendedGb","diskFreeGb",
            "os","source","sources","checkedAt","name","url","type","value","details","healthy");

    // A display-only projection for the initiating POST. Never serialize upstream text or arbitrary keys.
    private static final Set<String> EXTRA = Set.of("users","station","temperature","humidity","windSpeed","alert");
    private static final Set<String> MEASURES = Set.of("temperature","humidity","windSpeed","count","total",
            "pageNo","numOfRows","totalCount","uptime_seconds","resultCode","returnReasonCode","obsrValue");

    public JsonNode preview(byte[] bytes, String format) {
        try {
            var root = "XML".equals(format) ? new SafeXml().parse(bytes) : readJson(bytes);
            return project(root,"",0,new int[]{MAX_NODES});
        } catch (JacksonException | javax.xml.stream.XMLStreamException ignored) {
            return null;
        }
    }

    private JsonNode project(JsonNode node,String field,int depth,int[] left) {
        var factory=JsonNodeFactory.instance;
        var mask=factory.stringNode("•••");
        if (--left[0]<0 || depth>MAX_DEPTH) return mask;
        if (node.isObject()) {
            var out=factory.objectNode();
            for (var pair:node.properties()) {
                var key=pair.getKey();
                if (left[0]<=0) { out.set("masked",mask); break; }
                if (PUBLIC_FIELDS.contains(key) || ProviderAnalyzer.FIELDS.contains(key) || EXTRA.contains(key))
                    out.set(key,project(pair.getValue(),key,depth+1,left));
                else out.set("masked",mask);
            }
            return out;
        }
        if (node.isArray()) {
            var out=factory.arrayNode();
            for (var item:node) {
                if (left[0]<=0) { out.add(mask); break; }
                out.add(project(item,field,depth+1,left));
            }
            return out;
        }
        if (node.isNull() || node.isBoolean()) return node;
        String value=node.asString();
        if (field.equals("status") && value.matches("(?i)ok|up|down|healthy|unhealthy|error")
                || field.equals("service") && value.equals("MAPI")
                || field.equals("dataType") && value.matches("(?i)xml|json")
                || MEASURES.contains(field) && value.matches("-?[0-9]{1,8}([.][0-9]{1,4})?")) return node;
        return mask;
    }

    public record Inspection(Shape shape, boolean healthy) {}

    public Inspection inspectPublic(byte[] body) {
        try {
            var root = readJson(body);
            if (root == null || root.isMissingNode()) return new Inspection(null, false);
            var nodes = new ArrayList<Node>();
            boolean complete = visit(root, null, null, null, 0, nodes, PUBLIC_FIELDS);
            var status = root.get("status");
            boolean healthy = status != null && status.isString()
                    && status.asString().matches("(?i)up|ok|healthy");
            return new Inspection(new Shape(List.copyOf(nodes), !complete), healthy);
        } catch (JacksonException ignored) {
            return new Inspection(null, false);
        }
    }

    public Shape analyze(byte[] body) {
        return inspect(body, false).shape();
    }

    // Parent numbers refer to positions in this one observation, including the root at 0.
    private boolean visit(JsonNode value, Integer parent, String field, Integer index,
                          int depth, List<Node> nodes, java.util.Set<String> allowed) {
        if (nodes.size() == MAX_NODES || depth > MAX_DEPTH) return false;
        if (field != null && (field.length() > 64 || SENSITIVE.matcher(field).find()
                || (allowed != null && !allowed.contains(field))
                || field.matches("(?s).*[\\p{Cc}\\p{Cs}].*"))) {
            nodes.add(new Node(parent, null, null, "MASKED", null));
            return false;
        }
        boolean complete = true;
        int position = nodes.size();
        nodes.add(new Node(parent, field, index, value.getNodeType().name(), value.isArray() ? value.size() : null));
        if (value.isObject()) {
            for (var entry : value.properties()) {
                complete &= visit(entry.getValue(), position, entry.getKey(), null, depth + 1, nodes, allowed);
                if (nodes.size() == MAX_NODES && !complete) break;
            }
        } else if (value.isArray()) {
            for (int i = 0; i < value.size(); i++) {
                complete &= visit(value.get(i), position, null, i, depth + 1, nodes, allowed);
                if (nodes.size() == MAX_NODES && !complete) break;
            }
        }
        return complete;
    }
}
