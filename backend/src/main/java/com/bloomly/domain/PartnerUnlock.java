package com.bloomly.domain;

import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/** A short-lived unlock token. Only the SHA-256 hash of the token is stored. */
@Entity
@Table(name = "partner_unlock", indexes = {
        @Index(name = "ix_partner_unlock_user", columnList = "userId")},
        uniqueConstraints = @UniqueConstraint(name = "uq_partner_unlock_hash", columnNames = "tokenHash"))
public class PartnerUnlock {
    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID userId;
    @Column(nullable = false, length = 64)
    private String tokenHash;
    @Column(nullable = false)
    private Instant expiresAt;

    protected PartnerUnlock() {}

    public PartnerUnlock(UUID userId, String tokenHash, Instant expiresAt) {
        this.userId = userId;
        this.tokenHash = tokenHash;
        this.expiresAt = expiresAt;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public String getTokenHash() { return tokenHash; }
    public Instant getExpiresAt() { return expiresAt; }
}
