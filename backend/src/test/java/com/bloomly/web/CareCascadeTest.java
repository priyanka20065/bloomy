package com.bloomly.web;

// Feature: phase-8-medical-care, Property 15: Care deletion cascades remove exactly owned, dependent data

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static java.util.stream.Collectors.toSet;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;

/**
 * Parameterized persistence matrices for the two transactional care cascades.
 *
 * **Validates: Requirements 4.19–4.20, 11.17–11.20, 12.13, 14.5–14.6**
 */
@DataJpaTest
@ActiveProfiles("h2")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({CareIntegrity.class, CareCascadeTest.FixedClockConfig.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class CareCascadeTest {

    private static final UUID OWNER =
            UUID.fromString("10000000-0000-0000-0000-000000000001");
    private static final UUID OTHER_OWNER =
            UUID.fromString("20000000-0000-0000-0000-000000000002");

    @MockitoSpyBean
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

    @ParameterizedTest(name = "medicine cascade ignores malformed non-match: {0}")
    @EnumSource(MalformedMedicineId.class)
    void medicineDeletionRemovesExactlyOwnedMatchingLogs(
            MalformedMedicineId malformedKind) {
        Rec selected = saveRecord(OWNER, "medicine", mutable("name", "Selected"));
        Rec otherMedicine = saveRecord(OWNER, "medicine", mutable("name", "Other"));
        Rec foreignMedicine = saveRecord(
                OTHER_OWNER, "medicine", mutable("name", "Foreign"));

        saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", selected.getId().toString(), "status", "taken"));
        saveRecord(
                OWNER,
                "medicine_log",
                mutable(
                        "medicineId",
                        selected.getId().toString().toUpperCase(Locale.ROOT),
                        "status",
                        "skipped"));
        Rec otherMedicineLog = saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", otherMedicine.getId().toString()));
        Rec malformedLog = saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", malformedKind.value(selected.getId())));
        Rec missingDataLog = saveRecord(OWNER, "medicine_log", null);
        Rec foreignMatchingLog = saveRecord(
                OTHER_OWNER,
                "medicine_log",
                mutable("medicineId", selected.getId().toString()));
        Rec foreignOwnLog = saveRecord(
                OTHER_OWNER,
                "medicine_log",
                mutable("medicineId", foreignMedicine.getId().toString()));
        Rec wrongType = saveRecord(
                OWNER,
                "health_note",
                mutable("medicineId", selected.getId().toString()));
        Rec unrelated = saveRecord(OWNER, "mood", mutable("mood", "okay"));

        integrity.deleteOwnedRecord(OWNER, selected);

        assertEquals(
                Set.of(
                        otherMedicine.getId(),
                        foreignMedicine.getId(),
                        otherMedicineLog.getId(),
                        malformedLog.getId(),
                        missingDataLog.getId(),
                        foreignMatchingLog.getId(),
                        foreignOwnLog.getId(),
                        wrongType.getId(),
                        unrelated.getId()),
                recordIds());
        assertEquals(Set.of(), attachmentIds());
    }

    @ParameterizedTest(name = "vault cascade preserves valid references beside malformed value: {0}")
    @EnumSource(MalformedVaultEntry.class)
    void vaultDeletionRemovesExactlyUnsharedOwnedFiles(
            MalformedVaultEntry malformedKind) {
        Attachment unique = saveAttachment(OWNER);
        Attachment shared = saveAttachment(OWNER);
        Attachment mixedShared = saveAttachment(OWNER);
        Attachment referencedOnlyByOtherUser = saveAttachment(OWNER);
        Attachment unrelatedFile = saveAttachment(OWNER);
        Attachment unlinked = saveAttachment(OWNER);
        Attachment foreign = saveAttachment(OTHER_OWNER);

        Rec selected = saveRecord(
                OWNER,
                "vault_item",
                vaultItem(
                        unique.getId(),
                        shared.getId(),
                        mixedShared.getId(),
                        referencedOnlyByOtherUser.getId()));
        Rec sharingItem = saveRecord(OWNER, "vault_item", vaultItem(shared.getId()));
        Rec mixedMalformedItem = saveRecord(
                OWNER,
                "vault_item",
                mixedVaultItem(
                        mixedShared.getId(),
                        malformedKind.value(mixedShared.getId())));
        Rec unrelatedItem = saveRecord(
                OWNER, "vault_item", vaultItem(unrelatedFile.getId()));
        Rec foreignItem = saveRecord(
                OTHER_OWNER,
                "vault_item",
                vaultItem(foreign.getId(), referencedOnlyByOtherUser.getId()));
        Rec unrelatedRecord = saveRecord(
                OWNER, "medical_history", mutable("title", "History"));

        integrity.deleteOwnedRecord(OWNER, selected);

        assertEquals(
                Set.of(
                        sharingItem.getId(),
                        mixedMalformedItem.getId(),
                        unrelatedItem.getId(),
                        foreignItem.getId(),
                        unrelatedRecord.getId()),
                recordIds());
        assertEquals(
                Set.of(
                        shared.getId(),
                        mixedShared.getId(),
                        unrelatedFile.getId(),
                        unlinked.getId(),
                        foreign.getId()),
                attachmentIds());
    }

    @ParameterizedTest(name = "{0} repository failure rolls back every participating row")
    @EnumSource(CascadePath.class)
    void repositoryFailureBeforeCommitRollsBackTheCompleteCascade(CascadePath path) {
        switch (path) {
            case MEDICINE -> assertMedicineRollback();
            case VAULT -> assertVaultRollback();
        }
    }

    private void assertMedicineRollback() {
        Rec selected = saveRecord(OWNER, "medicine", mutable("name", "Selected"));
        Rec otherMedicine = saveRecord(OWNER, "medicine", mutable("name", "Other"));
        saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", selected.getId().toString()));
        saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", selected.getId().toString().toUpperCase(Locale.ROOT)));
        saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", otherMedicine.getId().toString()));
        saveRecord(
                OTHER_OWNER,
                "medicine_log",
                mutable("medicineId", selected.getId().toString()));
        saveRecord(OWNER, "mood", mutable("mood", "okay"));

        Set<UUID> recordsBefore = recordIds();
        Set<UUID> attachmentsBefore = attachmentIds();
        doThrow(new IllegalStateException("injected medicine delete failure"))
                .when(records)
                .delete(selected);

        assertThrows(
                IllegalStateException.class,
                () -> integrity.deleteOwnedRecord(OWNER, selected));

        verify(records).deleteAll(any());
        assertEquals(recordsBefore, recordIds());
        assertEquals(attachmentsBefore, attachmentIds());
    }

    private void assertVaultRollback() {
        Attachment first = saveAttachment(OWNER);
        Attachment failing = saveAttachment(OWNER);
        Attachment unrelatedFile = saveAttachment(OWNER);
        Attachment foreign = saveAttachment(OTHER_OWNER);
        Rec selected = saveRecord(
                OWNER, "vault_item", vaultItem(first.getId(), failing.getId()));
        saveRecord(
                OWNER, "vault_item", vaultItem(unrelatedFile.getId()));
        saveRecord(
                OTHER_OWNER, "vault_item", vaultItem(foreign.getId()));
        saveRecord(OWNER, "mood", mutable("mood", "okay"));

        Set<UUID> recordsBefore = recordIds();
        Set<UUID> attachmentsBefore = attachmentIds();
        doThrow(new IllegalStateException("injected attachment delete failure"))
                .when(attachments)
                .deleteOwned(failing.getId(), OWNER);

        assertThrows(
                IllegalStateException.class,
                () -> integrity.deleteOwnedRecord(OWNER, selected));

        verify(attachments).deleteOwned(first.getId(), OWNER);
        verify(attachments).deleteOwned(failing.getId(), OWNER);
        assertEquals(recordsBefore, recordIds());
        assertEquals(attachmentsBefore, attachmentIds());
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

    private Set<UUID> recordIds() {
        return records.findAll().stream().map(Rec::getId).collect(toSet());
    }

    private Set<UUID> attachmentIds() {
        return attachments.findAll().stream().map(Attachment::getId).collect(toSet());
    }

    private static Map<String, Object> vaultItem(UUID... fileIds) {
        return mutable(
                "fileIds",
                List.of(fileIds).stream().map(UUID::toString).toList());
    }

    private static Map<String, Object> mixedVaultItem(UUID validId, Object malformedValue) {
        List<Object> values = new ArrayList<>();
        values.add(validId.toString());
        values.add(malformedValue);
        return mutable("fileIds", values);
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new HashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }

    private enum CascadePath {
        MEDICINE,
        VAULT
    }

    private enum MalformedMedicineId {
        SUFFIXED_TEXT {
            @Override
            Object value(UUID selectedId) {
                return selectedId + "-other";
            }
        },
        SURROUNDED_BY_WHITESPACE {
            @Override
            Object value(UUID selectedId) {
                return " " + selectedId + " ";
            }
        },
        NUMBER {
            @Override
            Object value(UUID selectedId) {
                return 17;
            }
        },
        OBJECT {
            @Override
            Object value(UUID selectedId) {
                return Map.of("id", selectedId.toString());
            }
        },
        NULL_VALUE {
            @Override
            Object value(UUID selectedId) {
                return null;
            }
        };

        abstract Object value(UUID selectedId);
    }

    private enum MalformedVaultEntry {
        INVALID_TEXT {
            @Override
            Object value(UUID referencedId) {
                return "not-a-uuid";
            }
        },
        NON_CANONICAL_TEXT {
            @Override
            Object value(UUID referencedId) {
                return "1-1-1-1-1";
            }
        },
        NUMBER {
            @Override
            Object value(UUID referencedId) {
                return 23;
            }
        },
        OBJECT {
            @Override
            Object value(UUID referencedId) {
                return Map.of("id", referencedId.toString());
            }
        },
        NULL_VALUE {
            @Override
            Object value(UUID referencedId) {
                return null;
            }
        };

        abstract Object value(UUID referencedId);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClockConfig {
        @Bean
        Clock clock() {
            return Clock.fixed(Instant.parse("2026-01-01T00:30:00Z"), ZoneOffset.UTC);
        }
    }
}
