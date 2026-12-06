package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface RecRepository extends JpaRepository<Rec, UUID> {

    List<Rec> findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(UUID userId, String type);

    List<Rec> findByUserIdAndTypeAndRecordDateBetweenOrderByRecordDateDescCreatedAtDesc(
            UUID userId, String type, java.time.LocalDate from, java.time.LocalDate to);

    List<Rec> findByUserIdOrderByCreatedAtAsc(UUID userId);

    Optional<Rec> findByIdAndUserId(UUID id, UUID userId);

    Optional<Rec> findByUserIdAndClientId(UUID userId, String clientId);

    @Modifying
    @Query("delete from Rec r where r.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);
}
