package com.bloomly.domain;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.test.context.ActiveProfiles;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

@DataJpaTest
@ActiveProfiles("h2")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class AttachmentRepositoryTest {
    @Autowired AttachmentRepository repository;
    @Autowired TestEntityManager entityManager;

    @Test
    void findsOwnedMetadataWithoutReturningTheCiphertextEntity() {
        UUID ownerId = UUID.randomUUID();
        Attachment attachment = attachment(ownerId, "vault");
        repository.saveAndFlush(attachment);
        entityManager.clear();

        AttachmentMeta metadata = repository.findMetaByIdAndUserId(attachment.getId(), ownerId).orElseThrow();

        assertAll(
                () -> assertEquals(attachment.getId(), metadata.getId()),
                () -> assertEquals("vault", metadata.getPurpose()),
                () -> assertEquals("application/pdf", metadata.getContentType()),
                () -> assertEquals(123, metadata.getSizeBytes()),
                () -> assertEquals("report.pdf", metadata.getOriginalName()),
                () -> assertNotNull(metadata.getCreatedAt()),
                () -> assertFalse(metadata instanceof Attachment)
        );
    }

    @Test
    void hidesMetadataFromOtherOwnersAndForMissingAttachments() {
        UUID ownerId = UUID.randomUUID();
        Attachment attachment = repository.saveAndFlush(attachment(ownerId, "vault"));

        assertTrue(repository.findMetaByIdAndUserId(attachment.getId(), UUID.randomUUID()).isEmpty());
        assertTrue(repository.findMetaByIdAndUserId(UUID.randomUUID(), ownerId).isEmpty());
    }

    private static Attachment attachment(UUID ownerId, String purpose) {
        Attachment attachment = new Attachment();
        attachment.setUserId(ownerId);
        attachment.setPurpose(purpose);
        attachment.setContentType("application/pdf");
        attachment.setOriginalName("report.pdf");
        attachment.setSizeBytes(123);
        attachment.setSha256("a".repeat(64));
        attachment.setIv(new byte[12]);
        attachment.setData("encrypted-ciphertext".getBytes(StandardCharsets.UTF_8));
        return attachment;
    }
}
