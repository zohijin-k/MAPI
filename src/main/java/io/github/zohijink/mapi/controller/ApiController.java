package io.github.zohijink.mapi.controller;

import io.github.zohijink.mapi.dto.ApiRequest;
import io.github.zohijink.mapi.dto.ApiResponse;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.service.ApiService;
import io.github.zohijink.mapi.service.ExecutionService;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class ApiController {
    private final ApiService apis;
    private final ExecutionService executions;

    public ApiController(ApiService apis, ExecutionService executions) {
        this.apis = apis;
        this.executions = executions;
    }

    @GetMapping("/api/apis")
    public List<ApiResponse> getApis(@RequestParam(defaultValue = "0") int page,
                                     @RequestParam(defaultValue = "20") int size) {
        return apis.list(pageRequest(page, size));
    }

    @PostMapping("/api/apis")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse registerApi(@Valid @RequestBody ApiRequest api) {
        return apis.register(api);
    }

    @GetMapping("/api/apis/{id}")
    public ApiResponse getApi(@PathVariable long id) {
        return apis.get(id);
    }

    @PostMapping("/api/apis/{id}/executions")
    @ResponseStatus(HttpStatus.CREATED)
    public ExecutionResponse execute(@PathVariable long id) {
        return executions.execute(id);
    }

    @GetMapping("/api/apis/{id}/executions")
    public List<ExecutionResponse> history(@PathVariable long id,
                                            @RequestParam(defaultValue = "0") int page,
                                            @RequestParam(defaultValue = "20") int size) {
        return executions.history(id, pageRequest(page, size));
    }

    @GetMapping("/api/executions/{id}")
    public ExecutionResponse getExecution(@PathVariable long id) {
        return executions.get(id);
    }

    private PageRequest pageRequest(int page, int size) {
        if (page < 0 || size < 1 || size > 100 || (long) page * size > Integer.MAX_VALUE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid page or size");
        }
        return PageRequest.of(page, size, Sort.Direction.DESC, "id");
    }
}
