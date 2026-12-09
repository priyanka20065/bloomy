package com.bloomly.web;

import com.bloomly.domain.AttachmentMeta;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.bloomly.files.AttachmentStorage;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Repository- and clock-backed validation for Phase 8 care records.
 * Static record-shape validation runs before this service.
 */
@Service
public class CareIntegrity {

    public static final String OFFSET_HEADER = "X-Bloomly-UTC-Offset-Minutes";

    private static final Duration LOGGED_AT_FUTURE_TOLERANCE = Duration.ofMinutes(5);
    private static final String UNKNOWN_MEDICINE =
            "medicineId does not identify an owned medicine";
    private static final String UNKNOWN_VAULT_FILE =
            "fileIds contains a file that is not owned by the current user";
    private static final String WRONG_VAULT_PURPOSE =
            "fileIds must reference purpose vault";

    private final RecRepository records;
    private final AttachmentRepository attachments;
    private final Clock clock;
    /** Absent in repository-only slice tests; then vault files are deleted straight from the table. */
    private final ObjectProvider<AttachmentStorage> storage;

    public CareIntegrity(
            RecRepository records,
            AttachmentRepository attachments,
            Clock clock) {
        this(records, attachments, clock, null);
    }

    @Autowired
    public CareIntegrity(
            RecRepository records,
            AttachmentRepository attachments,
            Clock clock,
            ObjectProvider<AttachmentStorage> storage) {
        this.records = records;
        this.attachments = attachments;
        this.clock = clock;
        this.storage = storage;
    }

    /** Deletes one owned file row, and its R2 object after commit when storage is available. */
    private void deleteOwnedFile(UUID fileId, UUID userId) {
        AttachmentStorage s = storage == null ? null : storage.getIfAvailable();
        if (s != null) s.deleteOwned(fileId, userId);
        else attachments.deleteOwned(fileId, userId);
    }

    /**
     * Applies owned-reference and request-time checks after {@link RecordRules} has
     * validated the record's static shape.
     *
     * @param currentRecordId the existing record id for an update, otherwise {@code null};
     *                        reserved for integrity rules that need self-exclusion
     */
    public void validate(
            UUID userId,
            String type,
            LocalDate recordDate,
            Map<String, Object> data,
            UUID currentRecordId,
            Integer utcOffsetMinutes) {
        switch (type) {
            case "medicine_log" -> validateMedicineLog(
                    userId, recordDate, data, utcOffsetMinutes);
            case "medical_history" -> validateMedicalHistory(
                    recordDate, data, utcOffsetMinutes);
            case "vault_item" -> validateVaultItem(userId, data);
            default -> {
                // No repository- or clock-backed rule applies to this type yet.
            }
        }
    }

    /**
     * Deletes one owned care record and its dependent data in the same transaction.
     * Repository scans and file deletes remain owner-scoped.
     */
    @Transactional
    public void deleteOwnedRecord(UUID userId, Rec record) {
        if (!userId.equals(record.getUserId())) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Record not found");
        }

        switch (record.getType()) {
            case "medicine" -> deleteMedicine(userId, record);
            case "vault_item" -> deleteVaultItem(userId, record);
            default -> throw new IllegalArgumentException(
                    "deleteOwnedRecord does not support record type " + record.getType());
        }
    }

    private void deleteMedicine(UUID userId, Rec record) {
        String medicineId = record.getId().toString();
        List<Rec> dependentLogs = records
                .findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(
                        userId, "medicine_log")
                .stream()
                .filter(log -> log.getData() != null
                        && medicineId.equalsIgnoreCase(
                                String.valueOf(log.getData().get("medicineId"))))
                .toList();

        records.deleteAll(dependentLogs);
        records.delete(record);
    }

    private void deleteVaultItem(UUID userId, Rec record) {
        Set<UUID> linkedFileIds = vaultFileIds(record);
        Set<UUID> referencedByOtherItems = new LinkedHashSet<>();

        records.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(
                        userId, "vault_item")
                .stream()
                .filter(item -> !record.getId().equals(item.getId()))
                .map(CareIntegrity::persistedVaultFileIds)
                .forEach(referencedByOtherItems::addAll);

        records.delete(record);
        linkedFileIds.stream()
                .filter(fileId -> !referencedByOtherItems.contains(fileId))
                .forEach(fileId -> deleteOwnedFile(fileId, userId));
    }

    private static Set<UUID> vaultFileIds(Rec record) {
        Map<String, Object> data = record.getData();
        Object value = data == null ? null : data.get("fileIds");
        if (!(value instanceof List<?> fileIds)) {
            throw new IllegalStateException("vault_item has invalid fileIds");
        }

        Set<UUID> parsed = new LinkedHashSet<>();
        for (Object entry : fileIds) {
            if (!(entry instanceof String text)) {
                throw new IllegalStateException("vault_item has invalid fileIds");
            }
            try {
                UUID id = UUID.fromString(text);
                if (!id.toString().equalsIgnoreCase(text)) {
                    throw new IllegalArgumentException();
                }
                parsed.add(id);
            } catch (IllegalArgumentException error) {
                throw new IllegalStateException("vault_item has invalid fileIds", error);
            }
        }
        return parsed;
    }

    /**
     * Extracts canonical references from other persisted items without allowing an
     * unrelated malformed value to abort deletion. Valid references in a mixed,
     * legacy/corrupt row still protect their files from deletion.
     */
    private static Set<UUID> persistedVaultFileIds(Rec record) {
        Map<String, Object> data = record.getData();
        Object value = data == null ? null : data.get("fileIds");
        if (!(value instanceof List<?> fileIds)) {
            return Set.of();
        }

        Set<UUID> parsed = new LinkedHashSet<>();
        for (Object entry : fileIds) {
            if (!(entry instanceof String text)) {
                continue;
            }
            try {
                UUID id = UUID.fromString(text);
                if (id.toString().equalsIgnoreCase(text)) {
                    parsed.add(id);
                }
            } catch (IllegalArgumentException ignored) {
                // Static validation rejects new malformed values; old corrupt values do not reference a file.
            }
        }
        return parsed;
    }

    private void validateMedicineLog(
            UUID userId,
            LocalDate recordDate,
            Map<String, Object> data,
            Integer utcOffsetMinutes) {
        UUID medicineId = parseMedicineId(data.get("medicineId"));
        Rec medicine = records.findByIdAndUserId(medicineId, userId)
                .filter(record -> "medicine".equals(record.getType()))
                .orElseThrow(() -> badRequest(UNKNOWN_MEDICINE));

        if ("scheduled".equals(medicine.getData().get("scheduleMode"))
                && data.get("scheduledTime") == null) {
            throw badRequest("medicine_log scheduledTime is required for a scheduled medicine");
        }

        Instant now = clock.instant();
        LocalDate requestLocalDay = TimeConfig.requestLocalDay(now, utcOffsetMinutes);
        if (recordDate != null && recordDate.isAfter(requestLocalDay)) {
            throw badRequest("medicine_log date must not be after the current local day");
        }

        Instant loggedAt = parseLoggedAt(data.get("loggedAt"));
        if (loggedAt.isAfter(now.plus(LOGGED_AT_FUTURE_TOLERANCE))) {
            throw badRequest("medicine_log loggedAt must not be more than five minutes after backend time");
        }
        data.put("loggedAt", loggedAt.toString());
    }

    private void validateMedicalHistory(
            LocalDate recordDate,
            Map<String, Object> data,
            Integer utcOffsetMinutes) {
        LocalDate requestLocalDay = TimeConfig.requestLocalDay(clock.instant(), utcOffsetMinutes);
        if (recordDate != null && recordDate.isAfter(requestLocalDay)) {
            throw badRequest("medical_history date must not be after the current local day");
        }

        Object year = data.get("year");
        if (year instanceof Number number && number.doubleValue() > requestLocalDay.getYear()) {
            throw badRequest("medical_history year must not be after the current local year");
        }
    }

    private void validateVaultItem(UUID userId, Map<String, Object> data) {
        Object value = data.get("fileIds");
        if (!(value instanceof List<?> fileIds)) {
            throw badRequest("vault_item fileIds must be a list of 1 to 10 UUIDs");
        }

        for (Object entry : fileIds) {
            UUID fileId = parseVaultFileId(entry);
            AttachmentMeta file = attachments.findMetaByIdAndUserId(fileId, userId)
                    .orElseThrow(() -> badRequest(UNKNOWN_VAULT_FILE));
            if (!"vault".equals(file.getPurpose())) {
                throw badRequest(WRONG_VAULT_PURPOSE);
            }
        }
    }

    private static UUID parseVaultFileId(Object value) {
        if (!(value instanceof String text)) {
            throw badRequest("vault_item fileIds entries must be UUIDs");
        }
        try {
            UUID id = UUID.fromString(text);
            if (!id.toString().equalsIgnoreCase(text)) throw new IllegalArgumentException();
            return id;
        } catch (IllegalArgumentException error) {
            throw badRequest("vault_item fileIds entries must be UUIDs");
        }
    }

    private static UUID parseMedicineId(Object value) {
        if (!(value instanceof String text)) {
            throw badRequest("medicine_log medicineId must be a UUID");
        }
        try {
            UUID id = UUID.fromString(text);
            if (!id.toString().equalsIgnoreCase(text)) throw new IllegalArgumentException();
            return id;
        } catch (IllegalArgumentException error) {
            throw badRequest("medicine_log medicineId must be a UUID");
        }
    }

    private static Instant parseLoggedAt(Object value) {
        if (!(value instanceof String text)) {
            throw badRequest("medicine_log loggedAt must be an ISO instant");
        }
        try {
            return Instant.parse(text);
        } catch (DateTimeParseException error) {
            throw badRequest("medicine_log loggedAt must be an ISO instant");
        }
    }

    private static ResponseStatusException badRequest(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }
}
