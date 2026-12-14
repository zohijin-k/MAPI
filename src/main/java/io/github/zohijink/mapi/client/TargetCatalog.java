package io.github.zohijink.mapi.client;

import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.Map;
import org.apache.hc.client5.http.impl.InMemoryDnsResolver;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class TargetCatalog {
    private final Map<String, URI> targets;
    private final InMemoryDnsResolver resolver = new InMemoryDnsResolver();

    @Autowired
    public TargetCatalog(@Value("${mapi.sample.url:}") String url,
                         @Value("${mapi.sample.ip:}") String ip) {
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
                || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw invalidTarget();
        }
        resolver.add(uri.getHost(), publicAddress(ip));
        targets = Map.of("sample", uri);
    }

    TargetCatalog(Map<String, URI> targets, InetAddress address) {
        this.targets = Map.copyOf(targets);
        targets.values().forEach(uri -> resolver.add(uri.getHost(), address));
    }

    public record Catalog(boolean demo, Map<String, URI> targets) {}

    public Catalog describe() {
        return new Catalog(targets.values().stream().anyMatch(uri -> "http".equals(uri.getScheme())), targets);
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
