package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface PushSubscriptionRepository extends JpaRepository<PushSubscription, UUID> {
    List<PushSubscription> findByUserId(UUID userId);

    Optional<PushSubscription> findFirstByEndpoint(String endpoint);

    long countByUserId(UUID userId);

    @Modifying
    @Transactional
    @Query("delete from PushSubscription s where s.userId = :userId and s.endpoint = :endpoint")
    int deleteByUserAndEndpoint(@Param("userId") UUID userId, @Param("endpoint") String endpoint);

    @Modifying
    @Transactional
    @Query("delete from PushSubscription s where s.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);
}