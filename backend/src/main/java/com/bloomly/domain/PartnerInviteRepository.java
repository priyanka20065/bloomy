package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

public interface PartnerInviteRepository extends JpaRepository<PartnerInvite, UUID> {
    Optional<PartnerInvite> findByCode(String code);

    Optional<PartnerInvite> findByOwnerId(UUID ownerId);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PartnerInvite i where i.ownerId = :ownerId")
    void deleteAllByOwner(@Param("ownerId") UUID ownerId);
}
