package io.github.zohijink.mapi.repository;

import io.github.zohijink.mapi.entity.ApiDefinition;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ApiRepository extends JpaRepository<ApiDefinition, Long> {}
