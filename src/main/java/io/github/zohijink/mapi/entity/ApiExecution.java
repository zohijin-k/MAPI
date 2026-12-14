package io.github.zohijink.mapi.entity;

import io.github.zohijink.mapi.dto.Observation;
import jakarta.persistence.*;
import java.time.Instant;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
public class ApiExecution {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private long apiId;
    @Column(length = 7)
    private String method;
    private Instant requestedAt;
    private Instant respondedAt;
    private long durationMs;
    private Integer externalStatus;
    private boolean success;
    @Column(length = 32)
    private String failure;
    @JdbcTypeCode(SqlTypes.JSON)
    private Observation observation;

    protected ApiExecution() {}

    public ApiExecution(long apiId, String method, Instant requestedAt, Instant respondedAt, long durationMs,
                        Integer externalStatus, String failure, Observation observation) {
        this.apiId = apiId;
        this.method = method;
        this.requestedAt = requestedAt;
        this.respondedAt = respondedAt;
        this.durationMs = durationMs;
        this.externalStatus = externalStatus;
        this.success = failure == null;
        this.failure = failure;
        this.observation = observation;
    }

    public Long getId() { return id; }
    public long getApiId() { return apiId; }
    public String getMethod() { return method; }
    public Instant getRequestedAt() { return requestedAt; }
    public Instant getRespondedAt() { return respondedAt; }
    public long getDurationMs() { return durationMs; }
    public Integer getExternalStatus() { return externalStatus; }
    public boolean isSuccess() { return success; }
    public String getFailure() { return failure; }
    public Observation getObservation() { return observation; }
}
