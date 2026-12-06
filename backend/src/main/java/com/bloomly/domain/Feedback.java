package com.bloomly.domain;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
/** A short message (and optional 1-5 rating) a signed-in user sent to the owner. Deleted with the account. */
@Entity
@Table(name = "feedback", indexes = @Index(name = "idx_feedback_user", columnList = "userId"))
public class Feedback {
    public static final int MAX_MESSAGE = 2000;
    public static final int MAX_APP_VERSION = 40;
    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID userId;
    @Column
    private Integer rating;
    @Column(nullable = false, length = MAX_MESSAGE)
    private String message;
    @Column(nullable = false)
    private Instant createdAt = Instant.now();
    @Column(length = MAX_APP_VERSION)
    private String appVersion;
    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public Integer getRating() { return rating; }
    public void setRating(Integer rating) { this.rating = rating; }
    public String getMessage() { return message; }
    public void setMessage(String message) { this.message = message; }
    public Instant getCreatedAt() { return createdAt; }
    public String getAppVersion() { return appVersion; }
    public void setAppVersion(String appVersion) { this.appVersion = appVersion; }
}
