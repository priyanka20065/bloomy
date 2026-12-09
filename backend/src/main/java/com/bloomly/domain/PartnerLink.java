package com.bloomly.domain;

import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/** Two linked users. A user is in at most one link (unique on each side, and checked in code across both sides). */
@Entity
@Table(name = "partner_link", uniqueConstraints = {
        @UniqueConstraint(name = "uq_partner_link_a", columnNames = "userA"),
        @UniqueConstraint(name = "uq_partner_link_b", columnNames = "userB")})
public class PartnerLink {
    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID userA;
    @Column(nullable = false)
    private UUID userB;
    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    public UUID getId() { return id; }
    public UUID getUserA() { return userA; }
    public void setUserA(UUID userA) { this.userA = userA; }
    public UUID getUserB() { return userB; }
    public void setUserB(UUID userB) { this.userB = userB; }
    public Instant getCreatedAt() { return createdAt; }

    public UUID other(UUID me) { return me.equals(userA) ? userB : userA; }
}
