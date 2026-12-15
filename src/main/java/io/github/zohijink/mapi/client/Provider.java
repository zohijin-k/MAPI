package io.github.zohijink.mapi.client;

import io.github.zohijink.mapi.dto.Parameters;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

// Only fixed operations. All query values here are public and safe to snapshot.
public enum Provider {
    TAGO("tago", "국토교통부 · 주변 버스정류소", "1613000/BusSttnInfoInqireService/getCrdntPrxmtSttnList",
            "serviceKey", "_type") {
        void addFields(Map<String, String> query, Instant now) {
            query.put("gpsLati", "36.3");
            query.put("gpsLong", "127.3");
        }
    },
    KMA("kma", "기상청 · 초단기실황", "1360000/VilageFcstInfoService_2.0/getUltraSrtNcst",
            "ServiceKey", "dataType") {
        void addFields(Map<String, String> query, Instant now) {
            var hour = now.atZone(ZoneId.of("Asia/Seoul")).minusHours(1);
            query.put("base_date", hour.format(DateTimeFormatter.ofPattern("yyyyMMdd", Locale.ROOT)));
            query.put("base_time", hour.format(DateTimeFormatter.ofPattern("HH'00'", Locale.ROOT)));
            query.put("nx", "55");
            query.put("ny", "127");
        }
    };

    public final String id;
    public final String label;
    final URI endpoint;
    final String keyName;
    private final String formatName;

    Provider(String id, String label, String path, String keyName, String formatName) {
        this.id = id;
        this.label = label;
        this.endpoint = URI.create("https://apis.data.go.kr/" + path);
        this.keyName = keyName;
        this.formatName = formatName;
    }

    abstract void addFields(Map<String, String> query, Instant now);

    public static Provider find(String target) {
        for (var provider : values()) if (provider.id.equals(target)) return provider;
        return null;
    }

    public boolean successCode(String code) { return "00".equals(code); }

    public record Plan(URI url, Map<String, String> parameters, String accept) {}

    public Plan plan(URI base, Parameters input, Instant now) {
        var query = new LinkedHashMap<String, String>();
        var type = input.type() == null ? "json" : input.type();
        query.put("pageNo", input.pageNo() == null ? "1" : input.pageNo().toString());
        query.put("numOfRows", input.numOfRows() == null ? "10" : input.numOfRows().toString());
        query.put(formatName, this == KMA ? type.toUpperCase(Locale.ROOT) : type);
        addFields(query, now);
        String suffix = query.entrySet().stream().map(e -> e.getKey() + "=" + encode(e.getValue()))
                .collect(Collectors.joining("&"));
        return new Plan(URI.create(base + "?" + suffix), Map.copyOf(query), "application/" + type);
    }

    static String encode(String raw) {
        return URLEncoder.encode(raw, StandardCharsets.UTF_8);
    }

    boolean validKey(String key) {
        return key != null && key.matches("[A-Za-z0-9+/=_-]{16,256}");
    }

    // The resulting URI is transient. Never return it in a Plan, DTO, exception or log.
    URI authenticate(Plan plan, String key) {
        if (!validKey(key) || !plan.url().toASCIIString().startsWith(endpoint + "?")) {
            throw new IllegalStateException("Invalid provider configuration");
        }
        return URI.create(plan.url() + "&" + keyName + "=" + encode(key));
    }
}
