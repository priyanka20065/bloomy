package com.bloomly.domain;
import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import java.time.Instant;
import java.util.UUID;
/**
 * An encrypted file (voice recording, note photo, vault document). {@code data} is AES-256-GCM ciphertext
 * including the tag. The byte columns are plain byte[] with VARBINARY (not @Lob) so the same mapping is
 * bytea on PostgreSQL and varbinary on H2.
 */
@Entity
@Table(name = "attachment", indexes = @Index(name = "idx_attachment_user", columnList = "userId,createdAt"))
public class Attachment {
    /** 10 MB plaintext + 16 byte GCM tag, with headroom. */
    public static final int MAX_DATA_COLUMN = 10 * 1024 * 1024 + 64;
    @Id
    private UUID id = UUID.randomUUID();
    @Column(nullable = false)
    private UUID userId;
    @Column(nullable = false, length = 10)
    private String purpose;
    @Column(nullable = false, length = 100)
    private String contentType;
    @Column(nullable = false, length = 200)
    private String originalName;
    @Column(nullable = false)
    private long sizeBytes;
    @Column(nullable = false, length = 64)
    private String sha256;
    @Column(nullable = false)
    private Instant createdAt = Instant.now();
    @JdbcTypeCode(SqlTypes.VARBINARY)
    @Column(nullable = false, length = 12)
    private byte[] iv;
    @JdbcTypeCode(SqlTypes.LONGVARBINARY)
    @Column(columnDefinition = "bytea") // bytea on Postgres and on H2 in PostgreSQL mode (H2 rejects BLOB there)
    private byte[] data;
    /** Object key (files/&lt;userId&gt;/&lt;id&gt;) when the ciphertext lives in R2; then {@code data} is null. */
    @Column(length = 200)
    private String storageKey;
    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public String getPurpose() { return purpose; }
    public void setPurpose(String purpose) { this.purpose = purpose; }
    public String getContentType() { return contentType; }
    public void setContentType(String contentType) { this.contentType = contentType; }
    public String getOriginalName() { return originalName; }
    public void setOriginalName(String originalName) { this.originalName = originalName; }
    public long getSizeBytes() { return sizeBytes; }
    public void setSizeBytes(long sizeBytes) { this.sizeBytes = sizeBytes; }
    public String getSha256() { return sha256; }
    public void setSha256(String sha256) { this.sha256 = sha256; }
    public Instant getCreatedAt() { return createdAt; }
    public byte[] getIv() { return iv; }
    public void setIv(byte[] iv) { this.iv = iv; }
    public byte[] getData() { return data; }
    public void setData(byte[] data) { this.data = data; }
    public String getStorageKey() { return storageKey; }
    public void setStorageKey(String storageKey) { this.storageKey = storageKey; }
}
