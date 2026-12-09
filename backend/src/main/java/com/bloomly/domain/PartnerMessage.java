package com.bloomly.domain;

import jakarta.persistence.*;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/** One short message between linked partners. The text is never logged. */
@Entity
@Table(name = "partner_message", indexes = @Index(name = "idx_partner_message_link", columnList = "linkId,createdAt"))
public class PartnerMessage {
    public static final int MAX_TEXT = 1000;

    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID linkId;
    @Column(nullable = false)
    private UUID senderId;
    @Column(name = "body", nullable = false, length = MAX_TEXT)
    private String text;
    @Column(nullable = false)
    private Instant createdAt = Instant.now().truncatedTo(ChronoUnit.MICROS);
    @Column
    private Instant readAt;
    /** Nullable so existing rows stay valid under ddl-auto update; null kind means text. */
    @Column
    private UUID attachmentId;
    @Column(length = 10)
    private String kind;
    @Column
    private Integer durationSec;

    public UUID getAttachmentId() { return attachmentId; }
    public void setAttachmentId(UUID attachmentId) { this.attachmentId = attachmentId; }
    public String getKind() { return kind == null ? "text" : kind; }
    public void setKind(String kind) { this.kind = kind; }
    public Integer getDurationSec() { return durationSec; }
    public void setDurationSec(Integer durationSec) { this.durationSec = durationSec; }

    public UUID getId() { return id; }
    public UUID getLinkId() { return linkId; }
    public void setLinkId(UUID linkId) { this.linkId = linkId; }
    public UUID getSenderId() { return senderId; }
    public void setSenderId(UUID senderId) { this.senderId = senderId; }
    public String getText() { return text; }
    public void setText(String text) { this.text = text; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getReadAt() { return readAt; }
    public void setReadAt(Instant readAt) { this.readAt = readAt; }
}
