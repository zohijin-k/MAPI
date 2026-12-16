package io.github.zohijink.mapi.controller;

import io.github.zohijink.mapi.dto.ApiRequest;
import io.github.zohijink.mapi.dto.ApiResponse;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.service.ApiService;
import io.github.zohijink.mapi.service.ExecutionService;
import jakarta.validation.Valid;
import java.util.List;
import io.github.zohijink.mapi.analysis.ResponseComparison;
import java.time.Instant;
import io.github.zohijink.mapi.dto.Parameters;
import io.github.zohijink.mapi.repository.ExecutionRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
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

    @GetMapping("/api/catalog")
    public ApiService.Catalog catalog() { return apis.catalog(); }

    @GetMapping("/api/dashboard")
    public ExecutionRepository.Dashboard dashboard() { return executions.dashboard(); }

    @PutMapping("/api/apis/{id}")
    public ApiResponse update(@PathVariable long id, @Valid @RequestBody ApiRequest request) {
        return apis.update(id, request);
    }

    @DeleteMapping("/api/apis/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable long id) { apis.delete(id); }

    @GetMapping("/api/executions")
    public List<ExecutionResponse> all(@RequestParam(defaultValue = "0") int page,
                                       @RequestParam(defaultValue = "20") int size,
                                       @RequestParam(defaultValue = "desc") String sort) {
        return executions.all(historyPage(page, size, sort));
    }

    @GetMapping("/api/executions/search")
    public ExecutionService.Filtered filtered(@RequestParam(required=false) Long api,
            @RequestParam(required=false) Boolean success, @RequestParam(required=false) Instant from,
            @RequestParam(required=false) Instant until, @RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="20") int size, @RequestParam(defaultValue="desc") String sort) {
        return executions.filter(api,success,from,until,historyPage(page,size,sort));
    }

    @GetMapping("/api/executions/{id}/compare")
    public ResponseComparison compare(@PathVariable long id, @RequestParam long with) {
        return executions.compare(id, with);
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
    public Object execute(@PathVariable long id, @Valid @RequestBody(required = false) Parameters input,
                          @RequestParam(defaultValue="false") boolean preview) {
        var submitted=executions.execute(id,input,preview);
        return preview ? submitted : submitted.run();
    }

    @GetMapping("/api/apis/{id}/executions")
    public List<ExecutionResponse> history(@PathVariable long id,
                                            @RequestParam(defaultValue = "0") int page,
                                            @RequestParam(defaultValue = "20") int size,
                                            @RequestParam(defaultValue = "desc") String sort) {
        return executions.history(id, historyPage(page, size, sort));
    }

    private PageRequest historyPage(int page, int size, String sort) {
        var request = pageRequest(page, size);
        return switch (sort) {
            case "asc" -> request.withSort(Sort.Direction.ASC, "id");
            case "desc" -> request;
            case "slow" -> request.withSort(Sort.by("durationMs", "id").descending());
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid sort");
        };
    }

    @GetMapping("/api/executions/{id}")
    public ResponseEntity<ExecutionResponse> getExecution(@PathVariable long id) {
        var run = executions.get(id);
        return ResponseEntity.ok().header("X-Api-Active", Boolean.toString(apis.isActive(run.apiId()))).body(run);
    }

    private PageRequest pageRequest(int page, int size) {
        if (page < 0 || size < 1 || size > 100 || (long) page * size > Integer.MAX_VALUE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid page or size");
        }
        return PageRequest.of(page, size, Sort.Direction.DESC, "id");
    }
}
