package io.github.zohijink.mapi.client;

import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.regex.Pattern;
import org.apache.hc.client5.http.impl.InMemoryDnsResolver;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriUtils;

@Component
public class TargetCatalog {
    private static final Pattern CREDENTIAL = Pattern.compile(
            "(?i)(?:service[-_]?key|api[-_]?key|(?:access[-_]?|refresh[-_]?)?token|authorization|cookie|password)"
                    + "[\"']?\\s*[:=]|\\bbearer\\s+[a-z0-9._~+/-]+=*");
    private final Map<String, URI> targets;
    private final InMemoryDnsResolver resolver = new InMemoryDnsResolver();

    @Autowired
    public TargetCatalog(@Value("${mapi.sample.url:}") String url,
                         @Value("${mapi.sample.ip:}") String ip,
                         @Value("${mapi.live.provider:}") String live,
                         @Value("${mapi.live.ip:}") String pin) {
        this(url, ip, live, pin, System.getenv("MAPI_SERVICE_KEY"));
    }

    TargetCatalog(String url, String ip) {
        this(url, ip, "", "", null);
    }

    TargetCatalog(String url, String ip, String live, String pin, String key) {
        if (!live.isEmpty() || !pin.isEmpty()) {
            Provider provider = Provider.find(live);
            if (provider == null || !provider.validKey(key) || !url.isEmpty() || !ip.isEmpty()) {
                throw invalidTarget();
            }
            resolver.add(provider.endpoint.getHost(), publicAddress(pin));
            targets = Map.of(provider.id, provider.endpoint);
            return;
        }
        if (url.isEmpty() && ip.isEmpty()) {
            targets = Map.of();
            return;
        }
        URI uri;
        try {
            uri = URI.create(url);
        } catch (IllegalArgumentException e) {
            throw invalidTarget();
        }
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null
                || !uri.getHost().matches("[a-z0-9.-]+\\.[a-z]{2,63}")
                || uri.getHost().endsWith(".localhost") || uri.getHost().endsWith(".local")
                || !uri.getHost().equals(uri.getRawAuthority()) || uri.getPort() != -1 || uri.getRawUserInfo() != null
                || uri.getRawQuery() != null || uri.getRawFragment() != null || containsCredential(url)) {
            throw invalidTarget();
        }
        resolver.add(uri.getHost(), publicAddress(ip));
        targets = Map.of("sample", uri);
    }

    TargetCatalog(Map<String, URI> targets, InetAddress address) {
        if (!address.isLoopbackAddress()) throw invalidTarget();
        this.targets = Map.copyOf(targets);
        targets.values().forEach(uri -> resolver.add(uri.getHost(), address));
    }

    public record Catalog(boolean demo, Map<String, URI> targets, Map<String, Map<String, String>> previews) {}

    public Catalog describe() {
        var previews = new java.util.HashMap<String, Map<String, String>>();
        targets.forEach((name, base) -> {
            var provider = Provider.find(name);
            if (provider != null) previews.put(name, provider.plan(base,
                    io.github.zohijink.mapi.dto.Parameters.EMPTY, java.time.Instant.now()).parameters());
        });
        return new Catalog(isDemo(), targets, Map.copyOf(previews));
    }

    boolean isDemo() {
        return targets.values().stream().anyMatch(uri -> "http".equals(uri.getScheme()));
    }

    public boolean containsCredential(String value) {
        if (value == null) return false;
        String key = System.getenv("MAPI_SERVICE_KEY");
        if (CREDENTIAL.matcher(value).find() || (key != null && !key.isBlank() && value.contains(key))) return true;
        if (!value.contains("%")) return false;
        // Decode percent escapes without treating '+' in credentials as a space.
        String decoded = UriUtils.decode(value.replaceAll("%(?![0-9a-fA-F]{2})", "%25"), StandardCharsets.UTF_8);
        return CREDENTIAL.matcher(decoded).find() || (key != null && !key.isBlank() && decoded.contains(key));
    }

    boolean permitsRegularGet(URI target) {
        if (target.getRawFragment() != null || containsCredential(target.getRawQuery())) return false;
        String requested = target.toASCIIString().split("[?]", 2)[0];
        return targets.entrySet().stream().anyMatch(entry -> Provider.find(entry.getKey()) == null
                && entry.getValue().toASCIIString().equals(requested));
    }

    public URI lookup(String name) {
        return name == null ? null : targets.get(name);
    }

    InMemoryDnsResolver resolver() { return resolver; }

    private static InetAddress publicAddress(String ip) {
        if (!ip.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) throw invalidTarget();
        try {
            // Parse literals without a DNS fallback, even on malformed input.
            String[] parts = ip.split("\\.");
            byte[] bytes = new byte[4];
            for (int i = 0; i < bytes.length; i++) {
                int part = Integer.parseInt(parts[i]);
                if (part > 255) throw invalidTarget();
                bytes[i] = (byte) part;
            }
            InetAddress address = InetAddress.getByAddress(bytes);
            int a = bytes[0] & 255, b = bytes[1] & 255, c = bytes[2] & 255;
            if (!address.getHostAddress().equals(ip) || a == 0 || a >= 224 || "168.63.129.16".equals(ip)
                    || address.isLoopbackAddress() || address.isSiteLocalAddress()
                    || address.isLinkLocalAddress() || (a == 100 && b >= 64 && b <= 127)
                    || (a == 192 && ((b == 0 && (c == 0 || c == 2)) || (b == 88 && c == 99)))
                    || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
                    || (a == 203 && b == 0 && c == 113)) throw invalidTarget();
            return address;
        } catch (UnknownHostException e) {
            throw invalidTarget();
        }
    }

    private static IllegalArgumentException invalidTarget() {
        return new IllegalArgumentException("Configure an approved HTTPS target and public IPv4 together");
    }
}
