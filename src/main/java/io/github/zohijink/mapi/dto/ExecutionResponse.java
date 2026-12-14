package io.github.zohijink.mapi.dto;

import io.github.zohijink.mapi.entity.ApiExecution;
import java.time.Instant;

public record ExecutionResponse(long id, long apiId, String method, Instant requestedAt, Instant respondedAt,
                                long durationMs, Integer externalStatus, boolean success,
                                String failure, Observation observation) {
    public static ExecutionResponse from(ApiExecution row) {
        return new ExecutionResponse(row.getId(), row.getApiId(), row.getMethod(), row.getRequestedAt(),
                row.getRespondedAt(), row.getDurationMs(), row.getExternalStatus(),
                row.isSuccess(), row.getFailure(), row.getObservation());
    }
}
