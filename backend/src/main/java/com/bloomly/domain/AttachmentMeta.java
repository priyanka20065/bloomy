package com.bloomly.domain;
import java.time.Instant;
import java.util.UUID;
/** Closed projection: Spring Data selects only these columns, so list queries never read the blob. */
public interface AttachmentMeta {
    UUID getId();
    String getPurpose();
    String getContentType();
    long getSizeBytes();
    String getOriginalName();
    Instant getCreatedAt();
}
