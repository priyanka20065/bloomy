package com.bloomly.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * One generic health/life record (note, task, meal, mood, water, medicine, period ...).
 * The payload lives in a JSON column so every module shares the same CRUD + sync pipeline.
 */
@Entity
@Table(name = "record",
        uniqueConstraints = @UniqueConstraint(columnNames = {"userId", "clientId"}),
        indexes = {
                @Index(name = "idx_record_user_type", columnList = "userId,type"),
                @Index(name = "idx_record_user_type_date", columnList = "userId,type,recordDate")
        })
public class Rec {

    @Id
    private UUID id = UUID.randomUUID();

    @Column(nullable = false)
    private UUID userId;

    @Column(nullable = false, length = 40)
    private String type;

    /** Client generated id: makes offline sync idempotent (no duplicates). */
    @Column(length = 96)
    private String clientId;

    private LocalDate recordDate;

    @JdbcTypeCode(SqlTypes.JSON)
    private Map<String, Object> data = new HashMap<>();

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    @PreUpdate
    void touch() { updatedAt = Instant.now(); }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public String getClientId() { return clientId; }
    public void setClientId(String clientId) { this.clientId = clientId; }
    public LocalDate getRecordDate() { return recordDate; }
    public void setRecordDate(LocalDate recordDate) { this.recordDate = recordDate; }
    public Map<String, Object> getData() { return data; }
    public void setData(Map<String, Object> data) { this.data = data; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
