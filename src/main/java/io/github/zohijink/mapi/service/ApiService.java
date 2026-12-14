package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.dto.ApiRequest;
import io.github.zohijink.mapi.dto.ApiResponse;
import io.github.zohijink.mapi.entity.ApiDefinition;
import io.github.zohijink.mapi.repository.ApiRepository;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ApiService {
    private final ApiRepository apis;
    private final TargetCatalog targets;

    public ApiService(ApiRepository apis, TargetCatalog targets) {
        this.apis = apis;
        this.targets = targets;
    }

    public ApiResponse register(ApiRequest request) {
        if (request.target() != null && targets.lookup(request.target()) == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown target");
        }
        return ApiResponse.from(apis.save(new ApiDefinition(
                request.name().strip(), request.method(), request.target())));
    }

    public ApiResponse get(long id) {
        return apis.findById(id).map(ApiResponse::from)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "API not found"));
    }

    public List<ApiResponse> list(Pageable page) {
        return apis.findAll(page).stream().map(ApiResponse::from).toList();
    }
}
