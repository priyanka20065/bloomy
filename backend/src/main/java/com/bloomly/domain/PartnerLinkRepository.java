package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

public interface PartnerLinkRepository extends JpaRepository<PartnerLink, UUID> {
    @Query("select l from PartnerLink l where l.userA = :user or l.userB = :user")
    Optional<PartnerLink> findByUser(@Param("user") UUID user);
}
