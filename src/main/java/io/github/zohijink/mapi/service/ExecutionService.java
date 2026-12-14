package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.ExternalApiClient;
import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.dto.Observation;
import io.github.zohijink.mapi.entity.ApiExecution;
import io.github.zohijink.mapi.repository.ExecutionRepository;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ExecutionService {
    private final ApiService apis;
    private final TargetCatalog targets;
    private final ExternalApiClient client;
    private final ResponseAnalyzer analyzer;
    private final ExecutionRepository executions;

    public ExecutionService(ApiService apis, TargetCatalog targets, ExternalApiClient client,
                            ResponseAnalyzer analyzer, ExecutionRepository executions) {
        this.apis = apis;
        this.targets = targets;
        this.client = client;
        this.analyzer = analyzer;
        this.executions = executions;
    }

    public ExecutionResponse execute(long apiId) {
        var api = apis.get(apiId);
        var target = targets.lookup(api.target());
        if (!"GET".equals(api.method()) || target == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Configured GET target required");
        }
        var result = client.get(target);
        boolean complete = result.failure() == null;
        var shape = complete ? analyzer.analyze(result.bytes()) : null;
        String failure = result.failure();
        if (complete) {
            if (result.status() < 200 || result.status() >= 300) failure = "HTTP_ERROR";
            else if (shape == null) failure = "INVALID_JSON";
        }
        var observation = new Observation(ExternalApiClient.REQUEST_HEADERS, result.headers(),
                result.bytes().length, complete, shape);
        var row = new ApiExecution(api.id(), api.method(), result.start(), result.response(),
                result.durationMs(), result.status(), failure, observation);
        return ExecutionResponse.from(executions.save(row));
    }

    public List<ExecutionResponse> history(long apiId, Pageable page) {
        apis.get(apiId);
        return executions.findByApiId(apiId, page).stream().map(ExecutionResponse::from).toList();
    }

    public ExecutionResponse get(long id) {
        return executions.findById(id).map(ExecutionResponse::from)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Execution not found"));
    }
}
