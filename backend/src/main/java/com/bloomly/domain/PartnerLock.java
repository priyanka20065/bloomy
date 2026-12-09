package com.bloomly.domain;

import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/** A user's separate Partner password (BCrypt hash). One row per user, created when they first set it. */
@Entity
@Table(name = "partner_lock")
public class PartnerLock {
    @Id
    private UUID userId;
    @Column(nullable = false, length = 100)
    private String passwordHash;
    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    protected PartnerLock() {}

    public PartnerLock(UUID userId, String passwordHash) {
        this.userId = userId;
        this.passwordHash = passwordHash;
    }

    public UUID getUserId() { return userId; }
    public String getPasswordHash() { return passwordHash; }
    public void setPasswordHash(String passwordHash) {
        this.passwordHash = passwordHash;
        this.updatedAt = Instant.now();
    }
    public Instant getUpdatedAt() { return updatedAt; }
}
