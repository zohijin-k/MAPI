package io.github.zohijink.mapi.client;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.net.*;
import java.util.*;
import org.apache.hc.client5.http.impl.InMemoryDnsResolver;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

@Component
public class MonitorCatalog {
    public record Route(String environment, String origin, String path, String kind, boolean automatic) {}
    private final List<Route> routes = new ArrayList<>();
    private final ExternalApiClient client;

    public MonitorCatalog(TargetCatalog playground, @Value("${mapi.monitor.routes:}") String config,
                          @Value("${mapi.timeout-ms:3000}") int timeout) {
        var resolver = new InMemoryDnsResolver();
        var pins = new HashMap<String, InetAddress>();
        try {
            if (!config.isBlank()) for (String line : config.split(";")) {
                String[] f = line.strip().split(",", -1);
                if (f.length != 5 || !f[0].matches("Local|Mock|Production|Preview")
                        || !f[1].matches("HEALTH|WEB|JSON") || !f[2].matches("manual|auto")
                        || f[3].length() > 460 || playground.containsCredential(f[3])) throw invalid();
                URI uri = URI.create(f[3]);
                String host = uri.getHost(), path = uri.getRawPath();
                boolean local = f[0].equals("Local") || f[0].equals("Mock");
                if (host == null || path == null || !path.matches("/[A-Za-z0-9_./-]{0,199}")
                        || path.contains("..") || path.contains("/./") || path.endsWith("/.") || path.contains("//"))
                    throw invalid();
                String origin;
                InetAddress ip;
                if (local) {
                    if (!"127.0.0.1".equals(host) || uri.getPort()<1024 || uri.getPort()>65535
                            || !host.equals(f[4])) throw invalid();
                    origin = "http://127.0.0.1:" + uri.getPort();
                    ip = InetAddress.getByAddress(new byte[]{127,0,0,1});
                } else {
                    if (!host.matches("[a-z0-9.-]+[.][a-z]{2,63}") || host.endsWith(".local")
                            || host.endsWith(".localhost") || host.endsWith(".internal")) throw invalid();
                    origin = "https://" + host;
                    ip = TargetCatalog.publicAddress(f[4]);
                }
                if (!f[3].equals(origin + path) || origin.length()>260
                        || !ip.equals(pins.getOrDefault(host, ip))
                        || routes.stream().anyMatch(r -> r.origin.equals(origin) && r.path.equals(path)
                            && r.environment.equals(f[0]))) throw invalid();
                pins.put(host, ip);
                resolver.add(host, ip);
                routes.add(new Route(f[0],origin,path,f[1],f[2].equals("auto")));
            }
        } catch (Exception ignored) {
            throw invalid();
        }
        client = new ExternalApiClient(playground, timeout, resolver);
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Check MAPI monitor route policy");
    }

    public List<Route> routes() { return List.copyOf(routes); }

    public Route require(String environment, String origin, String path, String kind) {
        return routes.stream().filter(r -> r.environment.equals(environment) && r.origin.equals(origin)
                && r.path.equals(path) && r.kind.equals(kind)).findFirst().orElseThrow(() ->
                new ResponseStatusException(HttpStatus.FORBIDDEN, "승인된 경로가 아닙니다."));
    }

    public ExternalApiClient.Result read(Route route) {
        if (!routes.contains(route)) throw invalid();
        return client.send(URI.create(route.origin + route.path), route.kind.equals("WEB") ? "text/html" : "application/json");
    }

    @PreDestroy
    void close() throws IOException { client.close(); }
}
