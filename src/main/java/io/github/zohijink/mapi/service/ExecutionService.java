package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.ExternalApiClient;
import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.dto.Observation;
import io.github.zohijink.mapi.entity.ApiExecution;
import io.github.zohijink.mapi.repository.ExecutionRepository;
import java.net.URI;
import java.util.List;
import io.github.zohijink.mapi.dto.Parameters;
import io.github.zohijink.mapi.analysis.ResponseComparison;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ExecutionService {
    private final ProviderExecution providers;
    private final ApiService apis;
    private final TargetCatalog targets;
    private final ExternalApiClient client;
    private final ResponseAnalyzer analyzer;
    private final ExecutionRepository executions;

    public ExecutionService(ApiService apis, TargetCatalog targets, ExternalApiClient client,
                            ResponseAnalyzer analyzer, ExecutionRepository executions, ProviderExecution providers) {
        this.providers = providers;
        this.apis = apis;
        this.targets = targets;
        this.client = client;
        this.analyzer = analyzer;
        this.executions = executions;
    }

    public ExecutionResponse execute(long apiId, Parameters input) {
        var api = apis.get(apiId);
        var target = targets.lookup(api.target());
        if (!"GET".equals(api.method()) || target == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Configured GET target required");
        }
        var parameters = api.parameters().override(input);
        var provider = io.github.zohijink.mapi.client.Provider.find(api.target());
        if (provider != null) {
            var row = providers.run(api, provider, target, parameters);
            return persist(row);
        }
        var url = URI.create(target.toASCIIString() + parameters.query());
        var result = client.get(url);
        boolean complete = result.failure() == null;
        var analysis = complete ? analyzer.inspect(result.bytes(), "business".equals(api.target()))
                : new ResponseAnalyzer.Analysis(null, "INCOMPLETE", false);
        String failure = result.failure();
        if (complete) {
            if (result.status() < 200 || result.status() >= 300) failure = "HTTP_ERROR";
            else if (analysis.applicationError()) failure = "API_ERROR";
            else if ("XML_LIKE".equals(analysis.format())) failure = "UNSUPPORTED_XML";
            else if (analysis.shape() == null) failure = "INVALID_JSON";
        }
        var observation = new Observation(ExternalApiClient.REQUEST_HEADERS, result.headers(),
                result.bytes().length, complete, analysis.shape(), analysis.format(), api.name(), api.target(), url.toASCIIString());
        var row = new ApiExecution(api.id(), api.method(), result.start(), result.response(),
                result.durationMs(), result.status(), failure, observation);
        return persist(row);
    }

    // A failed commit cannot undo an HTTP attempt or refund its separate reservation.
    public static final class SaveFailed extends RuntimeException {
        SaveFailed(RuntimeException cause) { super(cause); }
    }

    private ExecutionResponse persist(ApiExecution row) {
        try {
            return ExecutionResponse.from(executions.save(row));
        } catch (org.springframework.dao.DataAccessException | org.springframework.transaction.TransactionException e) {
            throw new SaveFailed(e);
        }
    }

    public ExecutionRepository.Dashboard dashboard() { return executions.dashboard(); }

    public ResponseComparison compare(long id, long with) {
        return ResponseComparison.compare(get(id), get(with));
    }

    public List<ExecutionResponse> all(Pageable page) {
        return executions.findAllBy(page).stream().map(ExecutionResponse::from).toList();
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
