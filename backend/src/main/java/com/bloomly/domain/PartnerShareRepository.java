package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.UUID;

public interface PartnerShareRepository extends JpaRepository<PartnerShare, UUID> {
    long countByLinkId(UUID linkId);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PartnerShare s where s.linkId = :linkId")
    void deleteAllByLink(@Param("linkId") UUID linkId);
}
