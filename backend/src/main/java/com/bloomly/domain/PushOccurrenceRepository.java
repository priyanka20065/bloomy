package com.bloomly.domain;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface PushOccurrenceRepository extends JpaRepository<PushOccurrence, UUID> {
    long countByUserId(UUID userId);

    List<PushOccurrence> findByUserIdOrderByFireAtAsc(UUID userId);

    @Query("select o from PushOccurrence o where o.fireAt <= :now order by o.fireAt asc")
    List<PushOccurrence> findDue(@Param("now") Instant now, Pageable page);

    @Modifying
    @Transactional
    @Query("delete from PushOccurrence o where o.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);

    @Modifying
    @Transactional
    @Query("delete from PushOccurrence o where o.subscriptionId = :subscriptionId")
    void deleteAllBySubscription(@Param("subscriptionId") UUID subscriptionId);
}