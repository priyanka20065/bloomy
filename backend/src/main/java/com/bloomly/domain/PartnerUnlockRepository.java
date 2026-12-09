package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface PartnerUnlockRepository extends JpaRepository<PartnerUnlock, UUID> {
    Optional<PartnerUnlock> findByTokenHash(String tokenHash);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PartnerUnlock u where u.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PartnerUnlock u where u.expiresAt < :now")
    void deleteExpired(@Param("now") Instant now);
}
