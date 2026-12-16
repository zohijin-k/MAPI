package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.dto.ApiRequest;
import io.github.zohijink.mapi.dto.ApiResponse;
import io.github.zohijink.mapi.entity.ApiDefinition;
import io.github.zohijink.mapi.repository.ApiRepository;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import io.github.zohijink.mapi.dto.Parameters;
import java.util.LinkedHashMap;
import io.github.zohijink.mapi.monitor.Observer;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ApiService {
    private static final Pattern PERSONAL = Pattern.compile(
            "(?i)[^\\s/@]+@[^\\s/@]+[.][a-z]{2,}|(?<![0-9])(?:01[016789][ -]?[0-9]{3,4}[ -]?[0-9]{4}"
                    + "|[0-9]{6}-[1-8][0-9]{6})(?![0-9])");

    private final ApiRepository apis;
    private final TargetCatalog targets;

    private final Observer observer;

    public ApiService(ApiRepository apis, TargetCatalog targets, Observer observer) {
        this.observer = observer;
        this.apis = apis;
        this.targets = targets;
    }

    public record Catalog(boolean demo, Map<String,URI> targets, Map<String,Map<String,String>> previews,
                          Map<String,String> projects) {}

    public Catalog catalog() {
        var regular=targets.describe();
        var endpoints=new LinkedHashMap<>(regular.targets());
        var projects=new LinkedHashMap<String,String>();
        observer.testTargets().forEach((key,t) -> {
            endpoints.put(key, URI.create(t.route().origin()+t.route().path()));
            projects.put(key,t.name());
        });
        return new Catalog(regular.demo(),endpoints,regular.previews(),projects);
    }

    @Transactional
    public ApiResponse register(ApiRequest request) {
        return configure(new ApiDefinition(), request);
    }

    @Transactional
    public ApiResponse update(long id, ApiRequest request) {
        return configure(active(id), request);
    }

    private boolean sensitive(String text) {
        if (text == null) return false;
        if (targets.containsCredential(text)) return true;
        var decoded = java.net.URLDecoder.decode(text.replaceAll("%(?![0-9a-fA-F]{2})", "%25"),
                java.nio.charset.StandardCharsets.UTF_8);
        return PERSONAL.matcher(decoded).find();
    }

    private ApiResponse configure(ApiDefinition api, ApiRequest request) {
        if (sensitive(request.name()) || sensitive(request.description())
                || sensitive(request.documentationUrl())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Credentials are not allowed");
        }
        if (request.target() != null && targets.lookup(request.target()) == null &&
                (!observer.testTargets().containsKey(request.target()) || !"GET".equals(request.method())
                  || !Parameters.EMPTY.equals(request.parameters()))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown target");
        }
        if (request.documentationUrl() != null && !validLink(request.documentationUrl())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Expected HTTPS documentation without query or credentials");
        }
        api.configure(request.name().strip(), request.method(), request.target(), request.description(),
                      request.documentationUrl(), request.parameters());
        return ApiResponse.from(apis.save(api));
    }

    // Display only. The server never fetches documentation URLs.
    private boolean validLink(String url) {
        try {
            var uri = URI.create(url);
            return "https".equals(uri.getScheme()) && uri.getHost() != null
                    && uri.getRawAuthority().equals(uri.getHost())
                    && uri.getRawQuery() == null && uri.getRawFragment() == null;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    @Transactional
    public void delete(long id) { active(id).archive(); }

    private ApiDefinition active(long id) {
        return apis.findByIdAndDeletedFalse(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "API not found"));
    }

    public boolean isActive(long id) { return apis.existsByIdAndDeletedFalse(id); }

    public ApiResponse get(long id) { return ApiResponse.from(active(id)); }

    public List<ApiResponse> list(Pageable page) {
        return apis.findByDeletedFalse(page).stream().map(ApiResponse::from).toList();
    }
}
