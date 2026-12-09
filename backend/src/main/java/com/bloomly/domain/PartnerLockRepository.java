package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.UUID;

public interface PartnerLockRepository extends JpaRepository<PartnerLock, UUID> {
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PartnerLock l where l.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);
}
