package com.bloomly.web;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;

@DataJpaTest
@ActiveProfiles("h2")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({CareIntegrity.class, CareVaultDeletionTest.FixedClockConfig.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class CareVaultDeletionTest {

    private static final UUID OWNER =
            UUID.fromString("10000000-0000-0000-0000-000000000001");
    private static final UUID OTHER_OWNER =
            UUID.fromString("20000000-0000-0000-0000-000000000002");

    @Autowired
    RecRepository records;

    @MockitoSpyBean
    AttachmentRepository attachments;

    @Autowired
    CareIntegrity integrity;

    @BeforeEach
    void clearDatabase() {
        records.deleteAllInBatch();
        attachments.deleteAllInBatch();
    }

    @Test
    void deletesUniqueFilesButPreservesSharedAndOtherOwnerData() {
        Attachment unique = saveAttachment(OWNER);
        Attachment shared = saveAttachment(OWNER);
        Attachment unlinked = saveAttachment(OWNER);
        Attachment foreign = saveAttachment(OTHER_OWNER);

        Rec selected = saveRecord(OWNER, "vault_item", vaultItem(unique.getId(), shared.getId()));
        Rec sharingItem = saveRecord(OWNER, "vault_item", vaultItem(shared.getId()));
        Rec foreignItem = saveRecord(
                OTHER_OWNER, "vault_item", vaultItem(foreign.getId(), unique.getId()));
        Rec unrelated = saveRecord(OWNER, "medical_history", mutable("title", "History"));

        integrity.deleteOwnedRecord(OWNER, selected);

        assertTrue(records.findById(selected.getId()).isEmpty());
        assertTrue(attachments.findById(unique.getId()).isEmpty());
        assertTrue(attachments.findById(shared.getId()).isPresent());
        assertTrue(attachments.findById(unlinked.getId()).isPresent());
        assertTrue(attachments.findById(foreign.getId()).isPresent());
        assertTrue(records.findById(sharingItem.getId()).isPresent());
        assertTrue(records.findById(foreignItem.getId()).isPresent());
        assertTrue(records.findById(unrelated.getId()).isPresent());
    }

    @Test
    void ownerPredicateCannotDeleteForeignFileFromCorruptPersistedLink() {
        Attachment owned = saveAttachment(OWNER);
        Attachment foreign = saveAttachment(OTHER_OWNER);
        Rec selected = saveRecord(OWNER, "vault_item", vaultItem(owned.getId(), foreign.getId()));

        integrity.deleteOwnedRecord(OWNER, selected);

        assertTrue(records.findById(selected.getId()).isEmpty());
        assertTrue(attachments.findById(owned.getId()).isEmpty());
        assertTrue(attachments.findById(foreign.getId()).isPresent());
    }

    @Test
    void rejectsForeignAndUnsupportedRecordsWithoutDeletingAnything() {
        Attachment foreignFile = saveAttachment(OTHER_OWNER);
        Rec foreignItem = saveRecord(
                OTHER_OWNER, "vault_item", vaultItem(foreignFile.getId()));

        ResponseStatusException foreignError = assertThrows(
                ResponseStatusException.class,
                () -> integrity.deleteOwnedRecord(OWNER, foreignItem));
        assertEquals(HttpStatus.NOT_FOUND, foreignError.getStatusCode());
        assertTrue(records.findById(foreignItem.getId()).isPresent());
        assertTrue(attachments.findById(foreignFile.getId()).isPresent());

        Rec unsupported = saveRecord(OWNER, "medical_history", mutable("title", "History"));
        assertThrows(
                IllegalArgumentException.class,
                () -> integrity.deleteOwnedRecord(OWNER, unsupported));
        assertTrue(records.findById(unsupported.getId()).isPresent());
    }

    @Test
    void repositoryFailureRollsBackItemAndEarlierFileDeletes() {
        Attachment first = saveAttachment(OWNER);
        Attachment failing = saveAttachment(OWNER);
        Rec selected = saveRecord(
                OWNER, "vault_item", vaultItem(first.getId(), failing.getId()));

        doThrow(new IllegalStateException("injected attachment delete failure"))
                .when(attachments)
                .deleteOwned(failing.getId(), OWNER);

        assertThrows(
                IllegalStateException.class,
                () -> integrity.deleteOwnedRecord(OWNER, selected));

        verify(attachments).deleteOwned(first.getId(), OWNER);
        verify(attachments).deleteOwned(failing.getId(), OWNER);
        assertTrue(records.findById(selected.getId()).isPresent());
        assertTrue(attachments.findById(first.getId()).isPresent());
        assertTrue(attachments.findById(failing.getId()).isPresent());
    }

    private Rec saveRecord(UUID owner, String type, Map<String, Object> data) {
        Rec record = new Rec();
        record.setUserId(owner);
        record.setType(type);
        record.setData(data);
        return records.saveAndFlush(record);
    }

    private Attachment saveAttachment(UUID owner) {
        Attachment attachment = new Attachment();
        attachment.setUserId(owner);
        attachment.setPurpose("vault");
        attachment.setContentType("application/pdf");
        attachment.setOriginalName("document.pdf");
        attachment.setSizeBytes(3);
        attachment.setSha256("a".repeat(64));
        attachment.setIv(new byte[12]);
        attachment.setData(new byte[] {1, 2, 3});
        return attachments.saveAndFlush(attachment);
    }

    private static Map<String, Object> vaultItem(UUID... fileIds) {
        return mutable(
                "fileIds",
                List.of(fileIds).stream().map(UUID::toString).toList());
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new HashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClockConfig {
        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-01-01T00:30:00Z"), ZoneOffset.UTC);
        }
    }
}
