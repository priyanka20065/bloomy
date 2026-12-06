package com.bloomly.web;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static java.util.stream.Collectors.toSet;

@DataJpaTest
@ActiveProfiles("h2")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class CareIntegrityTest {

    private static final Instant NOW = Instant.parse("2026-01-01T00:30:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private static final UUID OWNER = UUID.fromString("10000000-0000-0000-0000-000000000001");
    private static final UUID OTHER_OWNER = UUID.fromString("20000000-0000-0000-0000-000000000002");
    private static final String UNKNOWN_MEDICINE =
            "medicineId does not identify an owned medicine";
    private static final String UNKNOWN_VAULT_FILE =
            "fileIds contains a file that is not owned by the current user";
    private static final String WRONG_VAULT_PURPOSE =
            "fileIds must reference purpose vault";

    @Autowired
    RecRepository records;

    @Autowired
    AttachmentRepository attachments;

    @Autowired
    TestEntityManager entityManager;

    @Autowired
    EntityManagerFactory entityManagerFactory;

    private CareIntegrity integrity;

    @BeforeEach
    void setUp() {
        integrity = new CareIntegrity(records, attachments, FIXED_CLOCK);
    }

    @Test
    void ownedScheduledMedicineRequiresScheduledTimeAndNormalizesAcceptedInstant() {
        Rec medicine = saveRecord(OWNER, "medicine", mutable("scheduleMode", "scheduled"));
        Map<String, Object> missingTime = validLog(medicine.getId());

        ResponseStatusException missingError = assertBad(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), missingTime, null, null));
        assertTrue(missingError.getReason().contains("scheduledTime"));

        Map<String, Object> accepted = validLog(medicine.getId());
        accepted.put("scheduledTime", "08:15");
        accepted.put("loggedAt", "2026-01-01T02:35:00+02:00");

        assertDoesNotThrow(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), accepted, null, null));
        assertEquals("2026-01-01T00:35:00Z", accepted.get("loggedAt"));
    }

    @Test
    void asNeededMedicineAllowsOmittedScheduledTime() {
        Rec medicine = saveRecord(OWNER, "medicine", mutable("scheduleMode", "as_needed"));
        Map<String, Object> log = validLog(medicine.getId());

        assertDoesNotThrow(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), log, null, null));
    }

    @Test
    void missingForeignAndWrongTypeMedicineReferencesShareOneError() {
        Rec foreignMedicine = saveRecord(
                OTHER_OWNER, "medicine", mutable("scheduleMode", "as_needed"));
        Rec wrongType = saveRecord(
                OWNER, "medical_history", mutable("title", "Not a medicine"));

        for (UUID id : List.of(UUID.randomUUID(), foreignMedicine.getId(), wrongType.getId())) {
            ResponseStatusException error = assertBad(() -> integrity.validate(
                    OWNER,
                    "medicine_log",
                    LocalDate.of(2026, 1, 1),
                    validLog(id),
                    null,
                    null));
            assertEquals(UNKNOWN_MEDICINE, error.getReason());
        }
    }

    @Test
    void medicineLogDateUsesTheRequestOffsetLocalDay() {
        Rec medicine = saveRecord(OWNER, "medicine", mutable("scheduleMode", "as_needed"));
        Map<String, Object> log = validLog(medicine.getId());

        ResponseStatusException error = assertBad(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), log, null, -60));
        assertTrue(error.getReason().contains("date"));

        assertDoesNotThrow(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), log, null, 60));
    }

    @Test
    void loggedAtAcceptsFiveMinuteBoundaryAndRejectsAnythingLater() {
        Rec medicine = saveRecord(OWNER, "medicine", mutable("scheduleMode", "as_needed"));
        Map<String, Object> boundary = validLog(medicine.getId());
        boundary.put("loggedAt", "2026-01-01T00:35:00Z");

        assertDoesNotThrow(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), boundary, null, null));

        Map<String, Object> tooLate = validLog(medicine.getId());
        tooLate.put("loggedAt", "2026-01-01T00:35:00.000000001Z");
        ResponseStatusException error = assertBad(() -> integrity.validate(
                OWNER, "medicine_log", LocalDate.of(2026, 1, 1), tooLate, null, null));
        assertTrue(error.getReason().contains("loggedAt"));
    }

    @Test
    void medicalHistoryDateAndYearUseTheSameRequestLocalDay() {
        ResponseStatusException dateError = assertBad(() -> integrity.validate(
                OWNER,
                "medical_history",
                LocalDate.of(2026, 1, 1),
                mutable(),
                null,
                -60));
        assertTrue(dateError.getReason().contains("date"));

        ResponseStatusException yearError = assertBad(() -> integrity.validate(
                OWNER,
                "medical_history",
                null,
                mutable("year", 2026),
                null,
                -60));
        assertTrue(yearError.getReason().contains("year"));

        assertDoesNotThrow(() -> integrity.validate(
                OWNER,
                "medical_history",
                LocalDate.of(2025, 12, 31),
                mutable(),
                null,
                -60));
        assertDoesNotThrow(() -> integrity.validate(
                OWNER,
                "medical_history",
                LocalDate.of(2026, 1, 1),
                mutable(),
                null,
                60));
        assertDoesNotThrow(() -> integrity.validate(
                OWNER,
                "medical_history",
                null,
                mutable("year", 2026),
                null,
                60));
    }

    @Test
    void ownedVaultFilesUseMetadataLookupWithoutLoadingAttachmentEntities() {
        Attachment first = saveAttachment(OWNER, "vault");
        Attachment second = saveAttachment(OWNER, "vault");
        entityManager.clear();

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean statisticsWereEnabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        try {
            statistics.clear();

            assertDoesNotThrow(() -> integrity.validate(
                    OWNER,
                    "vault_item",
                    null,
                    vaultItem(first.getId(), second.getId()),
                    null,
                    null));

            assertEquals(0, statistics.getEntityLoadCount());
        } finally {
            statistics.clear();
            statistics.setStatisticsEnabled(statisticsWereEnabled);
        }
    }

    @Test
    void missingAndForeignVaultReferencesShareOneNonRevealingError() {
        Attachment foreign = saveAttachment(OTHER_OWNER, "vault");

        for (UUID id : List.of(UUID.randomUUID(), foreign.getId())) {
            ResponseStatusException error = assertBad(() -> integrity.validate(
                    OWNER,
                    "vault_item",
                    null,
                    vaultItem(id),
                    null,
                    null));
            assertEquals(UNKNOWN_VAULT_FILE, error.getReason());
        }
    }

    @Test
    void ownedWrongPurposeVaultReferenceReturnsAFieldNamingError() {
        Attachment noteFile = saveAttachment(OWNER, "note");

        ResponseStatusException error = assertBad(() -> integrity.validate(
                OWNER,
                "vault_item",
                null,
                vaultItem(noteFile.getId()),
                null,
                null));

        assertEquals(WRONG_VAULT_PURPOSE, error.getReason());
        assertTrue(error.getReason().contains("fileIds"));
    }

    @Test
    void updateRevalidatesEveryFileIdRemainingInTheSubmittedList() {
        Attachment removed = saveAttachment(OWNER, "vault");
        Attachment valid = saveAttachment(OWNER, "vault");
        Attachment wrongPurpose = saveAttachment(OWNER, "note");
        Rec existing = saveRecord(
                OWNER,
                "vault_item",
                vaultItem(removed.getId(), valid.getId(), wrongPurpose.getId()));

        ResponseStatusException error = assertBad(() -> integrity.validate(
                OWNER,
                "vault_item",
                null,
                vaultItem(valid.getId(), wrongPurpose.getId()),
                existing.getId(),
                null));
        assertEquals(WRONG_VAULT_PURPOSE, error.getReason());

        assertDoesNotThrow(() -> integrity.validate(
                OWNER,
                "vault_item",
                null,
                vaultItem(valid.getId()),
                existing.getId(),
                null));
    }

    @Test
    void medicineDeletionRemovesOnlyOwnedLogsForTheSelectedMedicine() {
        Rec selectedMedicine = saveRecord(
                OWNER, "medicine", mutable("scheduleMode", "as_needed"));
        Rec otherMedicine = saveRecord(
                OWNER, "medicine", mutable("scheduleMode", "scheduled"));
        Rec matchingLog = saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", selectedMedicine.getId().toString()));
        Rec matchingUppercaseLog = saveRecord(
                OWNER,
                "medicine_log",
                mutable(
                        "medicineId",
                        selectedMedicine.getId().toString().toUpperCase(Locale.ROOT)));
        Rec unrelatedLog = saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", otherMedicine.getId().toString()));
        Rec similarlyPrefixedLog = saveRecord(
                OWNER,
                "medicine_log",
                mutable("medicineId", selectedMedicine.getId() + "-other"));
        Rec otherUserLog = saveRecord(
                OTHER_OWNER,
                "medicine_log",
                mutable("medicineId", selectedMedicine.getId().toString()));
        Rec wrongType = saveRecord(
                OWNER,
                "health_note",
                mutable("medicineId", selectedMedicine.getId().toString()));
        Rec unrelatedRecord = saveRecord(OWNER, "mood", mutable("mood", "okay"));

        integrity.deleteOwnedRecord(OWNER, selectedMedicine);
        records.flush();
        entityManager.clear();

        Set<UUID> fixtureIds = Set.of(
                selectedMedicine.getId(),
                otherMedicine.getId(),
                matchingLog.getId(),
                matchingUppercaseLog.getId(),
                unrelatedLog.getId(),
                similarlyPrefixedLog.getId(),
                otherUserLog.getId(),
                wrongType.getId(),
                unrelatedRecord.getId());
        Set<UUID> remainingIds = records.findAll().stream()
                .map(Rec::getId)
                .filter(fixtureIds::contains)
                .collect(toSet());
        assertEquals(
                Set.of(
                        otherMedicine.getId(),
                        unrelatedLog.getId(),
                        similarlyPrefixedLog.getId(),
                        otherUserLog.getId(),
                        wrongType.getId(),
                        unrelatedRecord.getId()),
                remainingIds);
        assertTrue(records.findById(matchingLog.getId()).isEmpty());
        assertTrue(records.findById(matchingUppercaseLog.getId()).isEmpty());
    }

    private Rec saveRecord(UUID owner, String type, Map<String, Object> data) {
        Rec record = new Rec();
        record.setUserId(owner);
        record.setType(type);
        record.setData(data);
        return records.saveAndFlush(record);
    }

    private Attachment saveAttachment(UUID owner, String purpose) {
        Attachment attachment = new Attachment();
        attachment.setUserId(owner);
        attachment.setPurpose(purpose);
        attachment.setContentType("application/pdf");
        attachment.setOriginalName("document.pdf");
        attachment.setSizeBytes(3);
        attachment.setSha256("a".repeat(64));
        attachment.setIv(new byte[12]);
        attachment.setData(new byte[] {1, 2, 3});
        return attachments.saveAndFlush(attachment);
    }

    private static Map<String, Object> vaultItem(UUID... fileIds) {
        return mutable("fileIds", List.of(fileIds).stream().map(UUID::toString).toList());
    }

    private static Map<String, Object> validLog(UUID medicineId) {
        return mutable(
                "medicineId", medicineId.toString(),
                "status", "taken",
                "loggedAt", NOW.toString());
    }

    private static ResponseStatusException assertBad(Executable action) {
        ResponseStatusException error = assertThrows(ResponseStatusException.class, action);
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        return error;
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new HashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }
}
