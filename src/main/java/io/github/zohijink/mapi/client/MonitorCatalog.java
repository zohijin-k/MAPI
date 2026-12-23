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
    public record Route(String environment, String origin, String path, String kind, boolean automatic,
                        int timeoutMs, int dailyLimit) {}
    @Value("${mapi.stepnav.recheck:false}")
    private boolean localRecheck;
    @Value("${mapi.stepnav.auto.recheck:false}")
    private boolean autoRecheck;

    private final List<Route> routes = new ArrayList<>();
    private final Map<Integer,ExternalApiClient> clients = new HashMap<>();

    public MonitorCatalog(TargetCatalog playground, @Value("${mapi.monitor.routes:}") String config,
                          @Value("${mapi.timeout-ms:3000}") int timeout) {
        var resolver = new InMemoryDnsResolver();
        routes.addAll(validate(playground, config.isBlank() ? List.of() : Arrays.asList(config.split(";")), timeout, resolver));
        // A local refresh may wait for a provider GET; it has its own deadline.
        if (routes.stream().anyMatch(MonitorCatalog::sourceProbe))
            clients.put(20000, new ExternalApiClient(playground, 20000, resolver));
        for (Route r : routes) clients.computeIfAbsent(r.timeoutMs,
                ms -> new ExternalApiClient(playground, ms, resolver));
    }

    static final class InvalidRoute extends IllegalArgumentException {
        final int entry;
        InvalidRoute(int entry) {
            super("Check MAPI monitor route policy at entry " + entry);
            this.entry = entry;
        }
    }

    // Also used by the offline file checker. Never echo values in diagnostics.
    static List<Route> validate(TargetCatalog playground, List<String> lines, int timeout, InMemoryDnsResolver resolver) {
        var routes = new ArrayList<Route>();
        var pins = new HashMap<String, InetAddress>();
        int number = 0;
        try {
            for (String line : lines) {
                number++;
                String[] f = line.strip().split(",", -1);
                if ((f.length != 5 && f.length != 7) || !f[0].matches("Local|Mock|Production|Preview")
                        || !f[1].matches("HEALTH|WEB|JSON|API_JSON") || !f[2].matches("manual|auto")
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
                int deadline = f.length==7 ? Integer.parseInt(f[5]) : timeout;
                int limit = f.length==7 ? Integer.parseInt(f[6]) : 100;
                if (deadline<100 || deadline>75000 || limit<1 || limit>10000) throw invalid();
                boolean auto = f[2].equals("auto") && (f[0].equals("Production") || f[0].equals("Local"));
                routes.add(new Route(f[0],origin,path,f[1],auto,deadline,limit));
            }
        } catch (IllegalArgumentException | UnknownHostException ignored) {
            throw new InvalidRoute(number);
        }
        return routes;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Check MAPI monitor route policy");
    }

    public static boolean sourceProbe(Route r) {
        return r.environment.equals("Local") && r.kind.equals("HEALTH") && r.automatic
                && r.origin.matches("http://127[.]0[.]0[.]1:1870[1-4]") && r.path.equals("/api/health");
    }

    public boolean canRecheck(Route route) {
        return localRecheck && routes.contains(route) && sourceProbe(route);
    }

    public boolean canAutoRecheck(Route route) {
        return autoRecheck && canRecheck(route);
    }

    public ExternalApiClient.Result recheck(Route route) {
        if (!canRecheck(route)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        return clients.get(20000).recheckLocal(URI.create(route.origin).getPort());
    }

    public List<Route> routes() { return List.copyOf(routes); }

    public Route require(String environment, String origin, String path, String kind) {
        return routes.stream().filter(r -> r.environment.equals(environment) && r.origin.equals(origin)
                && r.path.equals(path) && r.kind.equals(kind)).findFirst().orElseThrow(() ->
                new ResponseStatusException(HttpStatus.FORBIDDEN, "승인된 경로가 아닙니다."));
    }

    public ExternalApiClient.Result read(Route route) {
        if (!routes.contains(route)) throw invalid();
        return clients.get(route.timeoutMs).send(URI.create(route.origin + route.path), route.kind.equals("WEB") ? "text/html" : "application/json");
    }

    @PreDestroy
    void close() throws IOException { for (var client : clients.values()) client.close(); }
}
