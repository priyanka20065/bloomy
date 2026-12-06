package com.bloomly.web;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.bloomly.web.RecordRules.bad;

/**
 * Static validation and canonicalization for Phase 8 care record data.
 * Unknown keys remain compatible with the generic record store.
 */
final class CareRules {
    private CareRules() {}

    private static final Set<String> MEDICINE_KINDS = Set.of("medicine", "supplement");
    private static final Set<String> SCHEDULE_MODES = Set.of("scheduled", "as_needed");
    private static final Set<String> MEDICINE_STATUSES = Set.of("active", "archived");
    private static final Set<String> MEDICINE_LOG_STATUSES = Set.of("taken", "skipped");
    private static final Set<String> HISTORY_KINDS = Set.of(
            "condition", "allergy", "procedure", "surgery", "hospitalization",
            "vaccination", "injury", "family_history", "other");
    private static final Set<String> HISTORY_STATUSES = Set.of("active", "resolved", "ongoing", "unknown");
    private static final Set<String> HISTORY_SOURCES = Set.of("user_entered", "profile_import");
    private static final Set<String> ALLERGY_SEVERITIES = Set.of("mild", "moderate", "severe", "unknown");
    private static final Set<String> VAULT_CATEGORIES = Set.of(
            "report", "prescription", "scan", "lab", "vaccination",
            "insurance", "identity", "bill", "other");
    private static final List<String> PROHIBITED_MEDICINE_FIELDS = List.of(
            "dose", "dosage", "strength", "amount", "quantity", "doseUnit", "amountUnit");
    private static final Pattern HHMM = Pattern.compile("^([01]\\d|2[0-3]):[0-5]\\d$");
    private static final Pattern ISO_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    static boolean handles(String type) {
        return switch (type) {
            case "medicine", "medicine_log", "medical_history", "vault_item" -> true;
            default -> false;
        };
    }

    static void check(String type, LocalDate recordDate, Map<String, Object> data) {
        switch (type) {
            case "medicine" -> medicine(recordDate, data);
            case "medicine_log" -> medicineLog(recordDate, data);
            case "medical_history" -> medicalHistory(recordDate, data);
            case "vault_item" -> vaultItem(recordDate, data);
            default -> { }
        }
    }

    private static void medicine(LocalDate startDate, Map<String, Object> data) {
        for (String field : PROHIBITED_MEDICINE_FIELDS) {
            if (data.containsKey(field)) bad("medicine " + field + " is not supported");
        }

        requiredTrimmedText(data, "name", 120);
        requiredOneOf(data, "kind", MEDICINE_KINDS);
        requiredOneOf(data, "scheduleMode", SCHEDULE_MODES);

        if ("scheduled".equals(data.get("scheduleMode"))) {
            scheduledTimes(data);
        } else if (data.containsKey("times")) {
            bad("medicine times must be omitted when scheduleMode is as_needed");
        }

        weekdays(data);

        LocalDate endDate = optionalIsoDate(data, "endDate");
        if (startDate != null && endDate != null && endDate.isBefore(startDate)) {
            bad("medicine endDate must be on or after the record date");
        }

        optionalText(data, "prescribingClinician", 120);
        optionalText(data, "reason", 500);
        optionalText(data, "note", 2000);
        requiredOneOf(data, "status", MEDICINE_STATUSES);
    }

    private static void medicineLog(LocalDate recordDate, Map<String, Object> data) {
        if (recordDate == null) bad("medicine_log date is required");

        requiredUuid(data, "medicineId", "medicine_log");
        optionalTime(data, "scheduledTime", "medicine_log");
        requiredOneOf(data, "status", MEDICINE_LOG_STATUSES, "medicine_log");
        requiredInstant(data, "loggedAt", "medicine_log");
        optionalText(data, "note", 1000, "medicine_log");
    }

    private static void medicalHistory(LocalDate recordDate, Map<String, Object> data) {
        requiredOneOf(data, "kind", HISTORY_KINDS, "medical_history");
        requiredTrimmedText(data, "title", 160, "medical_history");
        optionalOneOf(data, "status", HISTORY_STATUSES, "medical_history");

        Object year = data.get("year");
        if (year != null) optionalWholeNumberAtLeast(data, "year", 1000, "medical_history");
        if (recordDate != null && year != null) {
            bad("medical_history year cannot be used with date");
        }

        Object dateUncertain = data.get("dateUncertain");
        if (dateUncertain != null && !(dateUncertain instanceof Boolean)) {
            bad("medical_history dateUncertain must be true or false");
        }
        if (Boolean.TRUE.equals(dateUncertain) && recordDate == null && year == null) {
            bad("medical_history dateUncertain requires date or year");
        }

        optionalText(data, "clinician", 120, "medical_history");
        optionalText(data, "place", 200, "medical_history");
        optionalText(data, "notes", 5000, "medical_history");
        tags(data, "medical_history");
        requiredBoolean(data, "archived", "medical_history");
        requiredOneOf(data, "source", HISTORY_SOURCES, "medical_history");

        boolean allergy = "allergy".equals(data.get("kind"));
        if (!allergy) {
            if (data.containsKey("reaction")) {
                bad("medical_history reaction is only allowed when kind is allergy");
            }
            if (data.containsKey("severity")) {
                bad("medical_history severity is only allowed when kind is allergy");
            }
            return;
        }

        optionalText(data, "reaction", 1000, "medical_history");
        optionalOneOf(data, "severity", ALLERGY_SEVERITIES, "medical_history");
    }

    private static void vaultItem(LocalDate documentDate, Map<String, Object> data) {
        // The optional envelope date is the document date. It has no static relationship constraints.
        requiredTrimmedText(data, "title", 160, "vault_item");
        requiredOneOf(data, "category", VAULT_CATEGORIES, "vault_item");
        optionalText(data, "provider", 200, "vault_item");
        optionalText(data, "notes", 5000, "vault_item");
        tags(data, "vault_item");
        requiredBoolean(data, "favorite", "vault_item");
        requiredBoolean(data, "archived", "vault_item");
        requiredFileIds(data);
    }

    private static void requiredFileIds(Map<String, Object> data) {
        Object value = data.get("fileIds");
        if (!(value instanceof List<?> fileIds) || fileIds.isEmpty() || fileIds.size() > 10) {
            bad("vault_item fileIds must be a list of 1 to 10 UUIDs");
            return;
        }

        Set<UUID> seen = new HashSet<>();
        for (Object entry : fileIds) {
            if (!(entry instanceof String text)) {
                bad("vault_item fileIds entries must be UUIDs");
                return;
            }
            try {
                UUID uuid = UUID.fromString(text);
                if (!uuid.toString().equalsIgnoreCase(text)) throw new IllegalArgumentException();
                if (!seen.add(uuid)) bad("vault_item fileIds must not repeat");
            } catch (IllegalArgumentException e) {
                bad("vault_item fileIds entries must be UUIDs");
            }
        }
    }

    private static void requiredUuid(Map<String, Object> data, String field, String what) {
        Object value = data.get(field);
        if (value == null) {
            bad(what + " " + field + " is required");
            return;
        }
        if (!(value instanceof String text)) {
            bad(what + " " + field + " must be a UUID");
            return;
        }
        try {
            UUID uuid = UUID.fromString(text);
            if (!uuid.toString().equalsIgnoreCase(text)) throw new IllegalArgumentException();
        } catch (IllegalArgumentException e) {
            bad(what + " " + field + " must be a UUID");
        }
    }

    private static void requiredInstant(Map<String, Object> data, String field, String what) {
        Object value = data.get(field);
        if (value == null) {
            bad(what + " " + field + " is required");
            return;
        }
        if (!(value instanceof String text)) {
            bad(what + " " + field + " must be an ISO instant");
            return;
        }
        try {
            Instant.parse(text);
        } catch (DateTimeParseException e) {
            bad(what + " " + field + " must be an ISO instant");
        }
    }

    private static void optionalTime(Map<String, Object> data, String field, String what) {
        Object value = data.get(field);
        if (value != null && (!(value instanceof String text) || !HHMM.matcher(text).matches())) {
            bad(what + " " + field + " must be HH:mm");
        }
    }

    private static void optionalWholeNumberAtLeast(
            Map<String, Object> data, String field, int min, String what) {
        Object value = data.get(field);
        if (!(value instanceof Number number)) {
            bad(what + " " + field + " must be a whole number of at least " + min);
            return;
        }
        double numeric = number.doubleValue();
        if (!Double.isFinite(numeric) || numeric != Math.rint(numeric) || numeric < min) {
            bad(what + " " + field + " must be a whole number of at least " + min);
        }
    }

    private static void requiredBoolean(Map<String, Object> data, String field, String what) {
        Object value = data.get(field);
        if (value == null) {
            bad(what + " " + field + " is required");
        }
        if (!(value instanceof Boolean)) {
            bad(what + " " + field + " must be true or false");
        }
    }

    private static void tags(Map<String, Object> data, String what) {
        Object value = data.get("tags");
        if (value == null) return;
        if (!(value instanceof List<?> tags)) {
            bad(what + " tags must be a list");
            return;
        }
        if (tags.size() > 12) bad(what + " tags can hold at most 12 entries");

        List<String> canonical = new ArrayList<>(tags.size());
        Set<String> seen = new HashSet<>();
        for (Object entry : tags) {
            if (!(entry instanceof String tag)) {
                bad(what + " tags entries must be text");
                return;
            }
            String trimmed = tag.trim();
            if (trimmed.isEmpty() || trimmed.length() > 30) {
                bad(what + " tags entries must be 1 to 30 characters");
            }
            if (!seen.add(trimmed)) bad(what + " tags must not repeat");
            canonical.add(trimmed);
        }
        data.put("tags", canonical);
    }

    private static void requiredTrimmedText(Map<String, Object> data, String field, int max) {
        requiredTrimmedText(data, field, max, "medicine");
    }

    private static void requiredTrimmedText(
            Map<String, Object> data, String field, int max, String what) {
        Object value = data.get(field);
        if (!(value instanceof String text)) {
            bad(value == null
                    ? what + " " + field + " is required"
                    : what + " " + field + " must be text");
            return;
        }
        String trimmed = text.trim();
        if (trimmed.isEmpty()) bad(what + " " + field + " is required");
        if (trimmed.length() > max) {
            bad(what + " " + field + " is too long (max " + max + " characters)");
        }
        data.put(field, trimmed);
    }

    private static void requiredOneOf(Map<String, Object> data, String field, Set<String> allowed) {
        requiredOneOf(data, field, allowed, "medicine");
    }

    private static void requiredOneOf(
            Map<String, Object> data, String field, Set<String> allowed, String what) {
        Object value = data.get(field);
        if (!(value instanceof String text) || !allowed.contains(text)) {
            bad(what + " " + field + " must be one of " + new TreeSet<>(allowed));
        }
    }

    private static void optionalOneOf(
            Map<String, Object> data, String field, Set<String> allowed, String what) {
        Object value = data.get(field);
        if (value != null && (!(value instanceof String text) || !allowed.contains(text))) {
            bad(what + " " + field + " must be one of " + new TreeSet<>(allowed));
        }
    }

    private static void scheduledTimes(Map<String, Object> data) {
        Object value = data.get("times");
        if (!(value instanceof List<?> times) || times.isEmpty() || times.size() > 12) {
            bad("medicine times must be a list of 1 to 12 HH:mm values");
            return;
        }

        TreeSet<String> sorted = new TreeSet<>();
        for (Object entry : times) {
            if (!(entry instanceof String time) || !HHMM.matcher(time).matches()) {
                bad("medicine times entries must be HH:mm");
            }
            if (!sorted.add((String) entry)) bad("medicine times must not repeat");
        }
        data.put("times", new ArrayList<>(sorted));
    }

    private static void weekdays(Map<String, Object> data) {
        Object value = data.get("weekdays");
        if (value == null) return;
        if (!(value instanceof List<?> weekdays) || weekdays.isEmpty() || weekdays.size() > 7) {
            bad("medicine weekdays must be a list of 1 to 7 weekdays (0-6)");
            return;
        }

        TreeSet<Integer> sorted = new TreeSet<>();
        for (Object entry : weekdays) {
            if (!(entry instanceof Number number)) {
                bad("medicine weekdays entries must be whole numbers 0 to 6");
                return;
            }
            double day = number.doubleValue();
            if (!Double.isFinite(day) || day != Math.rint(day) || day < 0 || day > 6) {
                bad("medicine weekdays entries must be whole numbers 0 to 6");
            }
            if (!sorted.add((int) day)) bad("medicine weekdays must not repeat");
        }
        data.put("weekdays", new ArrayList<>(sorted));
    }

    private static LocalDate optionalIsoDate(Map<String, Object> data, String field) {
        Object value = data.get(field);
        if (value == null) return null;
        if (!(value instanceof String text) || !ISO_DATE.matcher(text).matches()) {
            bad("medicine " + field + " must be an ISO date (YYYY-MM-DD)");
            return null;
        }
        try {
            return LocalDate.parse(text);
        } catch (DateTimeParseException e) {
            bad("medicine " + field + " is not a valid date");
            return null;
        }
    }

    private static void optionalText(Map<String, Object> data, String field, int max) {
        optionalText(data, field, max, "medicine");
    }

    private static void optionalText(
            Map<String, Object> data, String field, int max, String what) {
        Object value = data.get(field);
        if (value == null) return;
        if (!(value instanceof String text)) {
            bad(what + " " + field + " must be text");
            return;
        }
        if (text.length() > max) {
            bad(what + " " + field + " is too long (max " + max + " characters)");
        }
    }
}
