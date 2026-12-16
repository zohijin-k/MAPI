package io.github.zohijink.mapi.repository;

import io.github.zohijink.mapi.entity.ApiExecution;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface ExecutionRepository extends JpaRepository<ApiExecution, Long>, org.springframework.data.jpa.repository.JpaSpecificationExecutor<ApiExecution> {
    interface Dashboard {
        long getRegistered();
        long getCalls();
        long getSucceeded();
        Double getAverageMs();
    }

    @Query(value = """
            SELECT (SELECT count(*) FROM api_definition WHERE NOT deleted) AS registered,
                   count(*) AS calls, count(*) FILTER (WHERE success) AS succeeded,
                   avg(duration_ms)::float8 AS "averageMs"
            FROM api_execution
            """, nativeQuery = true)
    Dashboard dashboard();

    List<ApiExecution> findAllBy(Pageable page);
    List<ApiExecution> findByApiId(long apiId, Pageable page);
}
