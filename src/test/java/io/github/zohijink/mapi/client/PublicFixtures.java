package io.github.zohijink.mapi.client;

import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

final class PublicFixtures {
    private static final java.util.concurrent.atomic.AtomicInteger intermittent =
            new java.util.concurrent.atomic.AtomicInteger();

    static void respond(HttpExchange exchange, boolean kma) throws IOException, InterruptedException {
        MockTargets.publicHits.incrementAndGet();
        var params = new HashMap<String, String>();
        for (String pair : exchange.getRequestURI().getRawQuery().split("&")) {
            String[] entry = pair.split("=");
            params.put(entry[0], entry[1]);
        }
        var request = exchange.getRequestHeaders();
        String type = params.get(kma ? "dataType" : "_type");
        if (!exchange.getRequestMethod().equals("GET") || request.containsKey("Cookie")
                || request.containsKey("Authorization") || params.size() != (kma ? 7 : 5)
                || type == null || !("application/" + type.toLowerCase(java.util.Locale.ROOT)).equals(request.getFirst("Accept"))
                || (kma ? !params.keySet().containsAll(java.util.List.of("base_date", "base_time", "nx", "ny"))
                        : !params.keySet().containsAll(java.util.List.of("gpsLati", "gpsLong")))) {
            exchange.sendResponseHeaders(403, -1);
            return;
        }
        int page = Integer.parseInt(params.get("pageNo"));
        int rows = Integer.parseInt(params.get("numOfRows"));
        var headers = exchange.getResponseHeaders();
        headers.set("Set-Cookie", "sid=private-cookie");
        headers.set("X-Api-Key", "private-key");
        if (page == 10 || page == 12) headers.set("Retry-After", "30");
        if (page == 6) headers.set("Retry-After", "60");
        if (page == 7) Thread.sleep(1700);
        if (page == 8) Thread.sleep(300);
        int status = switch (page) {
            case 5, 10 -> 503;
            case 6 -> 429;
            case 13, 14 -> 504;
            case 9 -> intermittent.getAndIncrement() % 2 == 0 ? 502 : 200;
            default -> 200;
        };
        boolean xml = type.equalsIgnoreCase("xml") || page == 4;
        String code = page == 3 ? "10" : page == 11 ? "22" : "00";
        int count = Math.max(0, Math.min(rows, 3 - (page - 1) * rows));
        String field = kma ? "obsrValue" : "nodenm";
        String body;
        if (page == 4) {
            body = "<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode>"
                    + "<errMsg>private-echo</errMsg></cmmMsgHeader></OpenAPI_ServiceResponse>";
        } else if (page == 14) {
            body = "{\"response\":{\"header\":{\"resultCode\":\"30\"}}}";
        } else if (status != 200) {
            body = "temporary";
        } else if (xml) {
            String item = "<item><%s>private-data</%s></item>".formatted(field, field);
            body = """
                    <response><header><resultCode>%s</resultCode><resultMsg>private-echo</resultMsg></header>
                    <body><items>%s</items><pageNo>%d</pageNo><numOfRows>%d</numOfRows>
                    <totalCount>3</totalCount></body></response>
                    """.formatted(code, item.repeat(count), page, rows);
        } else {
            String items = IntStream.range(0, count).mapToObj(i -> "{\"" + field + "\":\"private-data\"}")
                    .collect(Collectors.joining(","));
            body = """
                    {"response":{"header":{"resultCode":"%s","resultMsg":"private-echo"},
                    "body":{"items":{"item":[%s]},"pageNo":%d,"numOfRows":%d,"totalCount":3}}}
                    """.formatted(code, items, page, rows);
        }
        headers.set("Content-Type", xml ? "application/xml" : "application/json");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
    }
}
