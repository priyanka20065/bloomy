package com.bloomly.domain;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.UUID;
public interface FeedbackRepository extends JpaRepository<Feedback, UUID> {
    long countByUserId(UUID userId);
    @Modifying
    @Query("delete from Feedback f where f.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);
}
