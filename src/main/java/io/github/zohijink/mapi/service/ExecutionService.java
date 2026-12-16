package io.github.zohijink.mapi.service;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.ExternalApiClient;
import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.dto.ExecutionResponse;
import io.github.zohijink.mapi.dto.Observation;
import io.github.zohijink.mapi.entity.ApiExecution;
import io.github.zohijink.mapi.repository.ExecutionRepository;
import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import jakarta.persistence.criteria.Predicate;
import io.github.zohijink.mapi.monitor.Observer;
import tools.jackson.databind.JsonNode;
import java.util.List;
import io.github.zohijink.mapi.dto.Parameters;
import io.github.zohijink.mapi.analysis.ResponseComparison;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ExecutionService {
    private final Observer observer;
    private final ProviderExecution providers;
    private final ApiService apis;
    private final TargetCatalog targets;
    private final ExternalApiClient client;
    private final ResponseAnalyzer analyzer;
    private final ExecutionRepository executions;

    public ExecutionService(ApiService apis, TargetCatalog targets, ExternalApiClient client,
                            ResponseAnalyzer analyzer, ExecutionRepository executions, ProviderExecution providers, Observer observer) {
        this.observer = observer;
        this.providers = providers;
        this.apis = apis;
        this.targets = targets;
        this.client = client;
        this.analyzer = analyzer;
        this.executions = executions;
    }

    public record Submitted(ExecutionResponse run, JsonNode body) {}

    public Submitted execute(long apiId, Parameters input, boolean preview) {
        var api = apis.get(apiId);
        var target = targets.lookup(api.target());
        var shared = target==null && api.target()!=null ? observer.testTargets().get(api.target()) : null;
        if (!"GET".equals(api.method()) || (target == null && shared == null)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Configured GET target required");
        }
        var parameters = api.parameters().override(input);
        var provider = io.github.zohijink.mapi.client.Provider.find(api.target());
        if (provider != null) {
            var received = providers.run(api, provider, target, parameters);
            return submit(received.row(),received.bytes(),preview);
        }
        if (shared!=null && !Parameters.EMPTY.equals(parameters)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var url = shared==null ? URI.create(target.toASCIIString() + parameters.query())
                : URI.create(shared.route().origin()+shared.route().path());
        var result = shared==null ? client.get(url) : observer.test(shared);
        boolean complete = result.failure() == null;
        ResponseAnalyzer.Analysis analysis;
        if (!complete) analysis=new ResponseAnalyzer.Analysis(null,"INCOMPLETE",false);
        else if (shared!=null) {
            var safe=analyzer.inspectPublic(result.bytes());
            analysis=new ResponseAnalyzer.Analysis(safe.shape(),safe.shape()==null?"OTHER":"JSON",
                    shared.route().kind().equals("HEALTH") && safe.shape()!=null && !safe.healthy());
        } else analysis=analyzer.inspect(result.bytes(), "business".equals(api.target()));
        String failure = result.failure();
        if (complete) {
            if (result.status() < 200 || result.status() >= 300) failure = "HTTP_ERROR";
            else if (analysis.applicationError()) failure = shared==null?"API_ERROR":"UNHEALTHY";
            else if ("XML_LIKE".equals(analysis.format())) failure = "UNSUPPORTED_XML";
            else if (analysis.shape() == null) failure = "INVALID_JSON";
        }
        var observation = new Observation(ExternalApiClient.REQUEST_HEADERS, result.headers(),
                result.bytes().length, complete, analysis.shape(), analysis.format(), api.name(), api.target(), url.toASCIIString());
        var row = new ApiExecution(api.id(), api.method(), result.start(), result.response(),
                result.durationMs(), result.status(), failure, observation);
        return submit(row,result.bytes(),preview);
    }

    private Submitted submit(ApiExecution row,byte[] bytes,boolean preview) {
        var o=row.getObservation();
        var body=preview && o.bodyComplete() && o.shape()!=null ? analyzer.preview(bytes,o.format()) : null;
        return new Submitted(persist(row),body);
    }

    public record Filtered(List<ExecutionResponse> items,long total) {}

    public Filtered filter(Long api, Boolean success, Instant from, Instant until, Pageable page) {
        if (from!=null && until!=null && !from.isBefore(until)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var rows=executions.findAll((root,query,builder) -> {
            var conditions=new ArrayList<Predicate>();
            if (api!=null) conditions.add(builder.equal(root.get("apiId"),api));
            if (success!=null) conditions.add(builder.equal(root.get("success"),success));
            if (from!=null) conditions.add(builder.greaterThanOrEqualTo(root.get("requestedAt"),from));
            if (until!=null) conditions.add(builder.lessThan(root.get("requestedAt"),until));
            return builder.and(conditions.toArray(Predicate[]::new));
        },page);
        return new Filtered(rows.map(ExecutionResponse::from).getContent(),rows.getTotalElements());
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
