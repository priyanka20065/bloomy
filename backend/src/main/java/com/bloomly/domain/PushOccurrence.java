package com.bloomly.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** One reminder instant waiting to be sent as a push. Holds no user text, only a type, a route and a tag. */
@Entity
@Table(name = "push_occurrence", indexes = {
        @Index(name = "idx_push_occ_user", columnList = "userId"),
        @Index(name = "idx_push_occ_fire", columnList = "fireAt")})
public class PushOccurrence {
    public static final int MAX_TAG = 120;

    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID userId;
    /** Null means every subscription of the user. */
    @Column
    private UUID subscriptionId;
    @Column(nullable = false)
    private Instant fireAt;
    @Column(nullable = false, length = 20)
    private String type;
    @Column(nullable = false, length = 80)
    private String route;
    @Column(nullable = false, length = MAX_TAG)
    private String tag;

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public UUID getSubscriptionId() { return subscriptionId; }
    public void setSubscriptionId(UUID subscriptionId) { this.subscriptionId = subscriptionId; }
    public Instant getFireAt() { return fireAt; }
    public void setFireAt(Instant fireAt) { this.fireAt = fireAt; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public String getRoute() { return route; }
    public void setRoute(String route) { this.route = route; }
    public String getTag() { return tag; }
    public void setTag(String tag) { this.tag = tag; }
}