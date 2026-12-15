package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.dto.ApiRequest;
import io.github.zohijink.mapi.dto.ApiResponse;
import io.github.zohijink.mapi.entity.ApiDefinition;
import io.github.zohijink.mapi.repository.ApiRepository;
import java.net.URI;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ApiService {
    private final ApiRepository apis;
    private final TargetCatalog targets;

    public ApiService(ApiRepository apis, TargetCatalog targets) {
        this.apis = apis;
        this.targets = targets;
    }

    public TargetCatalog.Catalog catalog() { return targets.describe(); }

    @Transactional
    public ApiResponse register(ApiRequest request) {
        return configure(new ApiDefinition(), request);
    }

    @Transactional
    public ApiResponse update(long id, ApiRequest request) {
        return configure(active(id), request);
    }

    private ApiResponse configure(ApiDefinition api, ApiRequest request) {
        if (targets.containsCredential(request.name()) || targets.containsCredential(request.description())
                || targets.containsCredential(request.documentationUrl())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Credentials are not allowed");
        }
        if (request.target() != null && targets.lookup(request.target()) == null) {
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
