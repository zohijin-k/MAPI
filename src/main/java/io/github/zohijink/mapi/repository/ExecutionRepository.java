package io.github.zohijink.mapi.repository;

import io.github.zohijink.mapi.entity.ApiExecution;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ExecutionRepository extends JpaRepository<ApiExecution, Long> {
    List<ApiExecution> findByApiId(long apiId, Pageable page);
}
