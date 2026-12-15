package io.github.zohijink.mapi.analysis;

import io.github.zohijink.mapi.client.Provider;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import javax.xml.stream.XMLStreamException;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;

@Component
public class ProviderAnalyzer {
    private final ResponseAnalyzer structures;

    public ProviderAnalyzer(ResponseAnalyzer structures) {
        this.structures = structures;
    }

    // Keep only published names. An upstream server may echo credentials even as object keys.
    static final Set<String> FIELDS = Set.of("response", "header", "body", "resultCode", "resultMsg",
            "pageNo", "numOfRows", "totalCount", "dataType", "items", "item", "gpslati", "gpslong",
            "nodeid", "nodenm", "nodeno", "citycode", "baseDate", "baseTime", "nx", "ny", "category",
            "obsrValue", "OpenAPI_ServiceResponse", "cmmMsgHeader", "errMsg", "returnReasonCode");

    public record Page(int pageNo, int numOfRows, long totalCount, long pages, boolean hasNext, int received) {}
    public record Analysis(ResponseAnalyzer.Shape shape, String format, String code, Page page, String failure) {}

    public Analysis inspect(Provider provider, byte[] body) {
        if (body.length > 65536) return new Analysis(null, "INCOMPLETE", null, null, "BODY_TOO_LARGE");
        boolean xml = new String(body, StandardCharsets.UTF_8).replaceFirst("^\\uFEFF", "").stripLeading().startsWith("<");
        String format = xml ? "XML" : "JSON";
        try {
            JsonNode root = xml ? new SafeXml().parse(body) : structures.readJson(body);
            if (root == null || root.isMissingNode()) return invalid(format);
            var shape = structures.providerShape(root);
            var gateway = root.at("/OpenAPI_ServiceResponse/cmmMsgHeader");
            boolean rejected = !gateway.isMissingNode();
            var raw = rejected ? gateway.path("returnReasonCode") : root.at("/response/header/resultCode");
            String code = scalar(raw);
            if (code == null || !code.matches("[0-9]{1,3}")) {
                return new Analysis(shape, format, null, null, rejected ? "API_ERROR" : "INVALID_ENVELOPE");
            }
            if (rejected || !provider.successCode(code)) {
                return new Analysis(shape, format, code, null, "API_ERROR");
            }
            Page page = page(root.at("/response/body"));
            return new Analysis(shape, format, code, page, page == null ? "INVALID_PAGE" : null);
        } catch (JacksonException | XMLStreamException ignored) {
            return invalid(format);
        }
    }

    private Analysis invalid(String format) {
        return new Analysis(null, "UNPARSED", null, null, "INVALID_" + format);
    }

    private String scalar(JsonNode node) {
        return node.isString() || node.isIntegralNumber() ? node.asString() : null;
    }

    private long number(JsonNode node) {
        String value = scalar(node);
        return value != null && value.matches("[0-9]{1,12}") ? Long.parseLong(value) : -1;
    }

    private Page page(JsonNode body) {
        long no = number(body.path("pageNo"));
        long rows = number(body.path("numOfRows"));
        long total = number(body.path("totalCount"));
        if (no < 1 || no > 10000 || rows < 1 || rows > 100 || total < 0) return null;
        long pages = (total + rows - 1) / rows;
        var items = body.path("items");
        var item = items.isArray() ? items : items.path("item");
        if (!items.isMissingNode() && !items.isNull() && !items.isArray() && !items.isObject()
                && !(items.isString() && items.asString().isBlank())) return null;
        if (!item.isMissingNode() && !item.isObject() && !item.isArray()) return null;
        int count = item.isArray() ? item.size() : item.isObject() ? 1 : 0;
        if (item.isArray()) {
            for (var value : item) if (!value.isObject()) return null;
        }
        long available = Math.max(0, total - (no - 1) * rows);
        if (count > rows || count > available || (count == 0 && available > 0)) return null;
        return new Page((int) no, (int) rows, total, pages, no < pages, count);
    }
}
