package com.bloomly.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** One browser/device Web Push subscription of a user. Deleted with the account. */
@Entity
@Table(name = "push_subscription", indexes = {
        @Index(name = "idx_push_sub_user", columnList = "userId"),
        @Index(name = "idx_push_sub_endpoint", columnList = "endpoint")})
public class PushSubscription {
    public static final int MAX_ENDPOINT = 1000;

    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID userId;
    @Column(nullable = false, length = MAX_ENDPOINT)
    private String endpoint;
    @Column(nullable = false, length = 200)
    private String p256dh;
    @Column(nullable = false, length = 100)
    private String auth;
    @Column(nullable = false)
    private Instant createdAt = Instant.now();
    @Column
    private Instant lastSuccessAt;

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public String getEndpoint() { return endpoint; }
    public void setEndpoint(String endpoint) { this.endpoint = endpoint; }
    public String getP256dh() { return p256dh; }
    public void setP256dh(String p256dh) { this.p256dh = p256dh; }
    public String getAuth() { return auth; }
    public void setAuth(String auth) { this.auth = auth; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getLastSuccessAt() { return lastSuccessAt; }
    public void setLastSuccessAt(Instant lastSuccessAt) { this.lastSuccessAt = lastSuccessAt; }
}