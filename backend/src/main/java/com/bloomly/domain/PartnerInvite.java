package com.bloomly.domain;

import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/** A single-use invite code. One active invite per owner. */
@Entity
@Table(name = "partner_invite", uniqueConstraints = {
        @UniqueConstraint(name = "uq_partner_invite_code", columnNames = "code"),
        @UniqueConstraint(name = "uq_partner_invite_owner", columnNames = "ownerId")})
public class PartnerInvite {
    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false, length = 16)
    private String code;
    @Column(nullable = false)
    private UUID ownerId;
    @Column(nullable = false)
    private Instant expiresAt;
    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    public UUID getId() { return id; }
    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
    public UUID getOwnerId() { return ownerId; }
    public void setOwnerId(UUID ownerId) { this.ownerId = ownerId; }
    public Instant getExpiresAt() { return expiresAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }
    public Instant getCreatedAt() { return createdAt; }
}
