package io.github.zohijink.mapi.repository;

import io.github.zohijink.mapi.entity.ApiDefinition;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ApiRepository extends JpaRepository<ApiDefinition, Long> {
    boolean existsByIdAndDeletedFalse(long id);
    Optional<ApiDefinition> findByIdAndDeletedFalse(long id);
    List<ApiDefinition> findByDeletedFalse(Pageable page);
}
