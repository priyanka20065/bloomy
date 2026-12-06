package com.bloomly.web;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class CareRulesVaultTest {
    private static final String FILE_ID = "123e4567-e89b-12d3-a456-426614174000";

    @Test
    void handlesExactlyTheFourPhaseEightTypes() {
        assertTrue(CareRules.handles("medicine"));
        assertTrue(CareRules.handles("medicine_log"));
        assertTrue(CareRules.handles("medical_history"));
        assertTrue(CareRules.handles("vault_item"));

        assertFalse(CareRules.handles("lab_result"));
        assertFalse(CareRules.handles("appointment"));
        assertFalse(CareRules.handles("health_note"));
        assertFalse(CareRules.handles("note"));
        assertFalse(CareRules.handles("mood_log"));
        assertFalse(CareRules.handles("something_else"));
    }

    @Test
    void enforcesTrimmedVaultTitleBoundsAndType() {
        Map<String, Object> oneCharacter = validVault();
        oneCharacter.put("title", "  a  ");
        accepts("vault_item", null, oneCharacter);
        assertEquals("a", oneCharacter.get("title"));

        Map<String, Object> exactMaximum = validVault();
        exactMaximum.put("title", "  " + "t".repeat(160) + "  ");
        accepts("vault_item", null, exactMaximum);
        assertEquals("t".repeat(160), exactMaximum.get("title"));

        Map<String, Object> missing = validVault();
        missing.remove("title");
        rejects("vault_item", null, missing, "title");

        Map<String, Object> explicitNull = validVault();
        explicitNull.put("title", null);
        rejects("vault_item", null, explicitNull, "title");

        Map<String, Object> wrongType = validVault();
        wrongType.put("title", List.of("Document"));
        rejects("vault_item", null, wrongType, "title");

        Map<String, Object> blank = validVault();
        blank.put("title", " \t ");
        rejects("vault_item", null, blank, "title");

        Map<String, Object> tooLong = validVault();
        tooLong.put("title", "t".repeat(161));
        rejects("vault_item", null, tooLong, "title");
    }

    @ParameterizedTest(name = "vault category {0} is accepted exactly")
    @ValueSource(strings = {
            "report", "prescription", "scan", "lab", "vaccination",
            "insurance", "identity", "bill", "other"
    })
    void acceptsEveryExactVaultCategory(String category) {
        Map<String, Object> data = validVault();
        data.put("category", category);

        accepts("vault_item", null, data);
    }

    @Test
    void rejectsMissingMalformedAndUnknownVaultCategoriesByName() {
        Map<String, Object> missing = validVault();
        missing.remove("category");
        rejects("vault_item", null, missing, "category");

        Map<String, Object> explicitNull = validVault();
        explicitNull.put("category", null);
        rejects("vault_item", null, explicitNull, "category");

        for (Object value : List.of("Report", "medical", 1, List.of("report"))) {
            Map<String, Object> data = validVault();
            data.put("category", value);
            rejects("vault_item", null, data, "category");
        }
    }

    @Test
    void acceptsOmittedAndPresentDocumentDatesWithoutStaticRelationshipRules() {
        accepts("vault_item", null, validVault());
        accepts("vault_item", LocalDate.of(1900, 1, 1), validVault());
        accepts("vault_item", LocalDate.of(2028, 2, 29), validVault());
        accepts("vault_item", LocalDate.of(3000, 12, 31), validVault());
    }

    @Test
    void enforcesOptionalVaultTextBoundariesTypesAndContentPreservation() {
        Object[][] fields = {
                {"provider", 200},
                {"notes", 5000}
        };

        for (Object[] fixture : fields) {
            String field = (String) fixture[0];
            int maximum = (int) fixture[1];

            Map<String, Object> omitted = validVault();
            omitted.remove(field);
            accepts("vault_item", null, omitted);

            Map<String, Object> explicitNull = validVault();
            explicitNull.put(field, null);
            accepts("vault_item", null, explicitNull);

            Map<String, Object> empty = validVault();
            empty.put(field, "");
            accepts("vault_item", null, empty);

            Map<String, Object> exactMaximum = validVault();
            exactMaximum.put(field, "x".repeat(maximum));
            accepts("vault_item", null, exactMaximum);

            Map<String, Object> preserved = validVault();
            preserved.put(field, "  user-entered spacing  ");
            accepts("vault_item", null, preserved);
            assertEquals("  user-entered spacing  ", preserved.get(field));

            Map<String, Object> tooLong = validVault();
            tooLong.put(field, "x".repeat(maximum + 1));
            rejects("vault_item", null, tooLong, field);

            Map<String, Object> wrongType = validVault();
            wrongType.put(field, List.of("text"));
            rejects("vault_item", null, wrongType, field);
        }
    }

    @Test
    void canonicalizesAndValidatesEveryVaultTagBoundary() {
        Map<String, Object> omitted = validVault();
        accepts("vault_item", null, omitted);

        Map<String, Object> explicitNull = validVault();
        explicitNull.put("tags", null);
        accepts("vault_item", null, explicitNull);

        Map<String, Object> empty = validVault();
        empty.put("tags", List.of());
        accepts("vault_item", null, empty);

        List<String> rawTags = new ArrayList<>();
        List<String> canonicalTags = new ArrayList<>();
        rawTags.add("  " + "x".repeat(30) + "  ");
        canonicalTags.add("x".repeat(30));
        for (int index = 1; index < 12; index++) {
            rawTags.add("  tag-" + index + "  ");
            canonicalTags.add("tag-" + index);
        }
        Map<String, Object> twelveTags = validVault();
        twelveTags.put("tags", rawTags);
        accepts("vault_item", null, twelveTags);
        assertEquals(canonicalTags, twelveTags.get("tags"));

        Map<String, Object> wrongContainer = validVault();
        wrongContainer.put("tags", "tag");
        rejects("vault_item", null, wrongContainer, "tags");

        Map<String, Object> thirteenTags = validVault();
        thirteenTags.put("tags", numberedTags(13));
        rejects("vault_item", null, thirteenTags, "tags");

        Map<String, Object> wrongEntryType = validVault();
        wrongEntryType.put("tags", List.of("valid", 2));
        rejects("vault_item", null, wrongEntryType, "tags");

        Map<String, Object> blankEntry = validVault();
        blankEntry.put("tags", List.of(" \t "));
        rejects("vault_item", null, blankEntry, "tags");

        Map<String, Object> longEntry = validVault();
        longEntry.put("tags", List.of("x".repeat(31)));
        rejects("vault_item", null, longEntry, "tags");

        Map<String, Object> duplicateAfterTrim = validVault();
        duplicateAfterTrim.put("tags", List.of("repeat", "  repeat  "));
        rejects("vault_item", null, duplicateAfterTrim, "tags");
    }

    @Test
    void requiresFavoriteAndArchivedBooleansAtBothValues() {
        for (String field : List.of("favorite", "archived")) {
            for (boolean value : List.of(false, true)) {
                Map<String, Object> data = validVault();
                data.put(field, value);
                accepts("vault_item", null, data);
            }

            Map<String, Object> missing = validVault();
            missing.remove(field);
            rejects("vault_item", null, missing, field);

            Map<String, Object> explicitNull = validVault();
            explicitNull.put(field, null);
            rejects("vault_item", null, explicitNull, field);

            for (Object value : List.of("false", 0, List.of(false))) {
                Map<String, Object> malformed = validVault();
                malformed.put(field, value);
                rejects("vault_item", null, malformed, field);
            }
        }
    }

    @Test
    void acceptsOneThroughTenUniqueCanonicalFileIds() {
        for (int count = 1; count <= 10; count++) {
            Map<String, Object> data = validVault();
            data.put("fileIds", uniqueIds(count));
            accepts("vault_item", null, data);
        }

        Map<String, Object> uppercase = validVault();
        uppercase.put("fileIds", List.of(FILE_ID.toUpperCase()));
        accepts("vault_item", null, uppercase);
        assertEquals(List.of(FILE_ID.toUpperCase()), uppercase.get("fileIds"));

        Map<String, Object> empty = validVault();
        empty.put("fileIds", List.of());
        rejects("vault_item", null, empty, "fileIds");

        Map<String, Object> eleven = validVault();
        eleven.put("fileIds", uniqueIds(11));
        rejects("vault_item", null, eleven, "fileIds");
    }

    @Test
    void rejectsMissingMalformedInvalidAndDuplicateFileIdsByName() {
        Map<String, Object> missing = validVault();
        missing.remove("fileIds");
        rejects("vault_item", null, missing, "fileIds");

        Map<String, Object> explicitNull = validVault();
        explicitNull.put("fileIds", null);
        rejects("vault_item", null, explicitNull, "fileIds");

        Map<String, Object> wrongContainer = validVault();
        wrongContainer.put("fileIds", FILE_ID);
        rejects("vault_item", null, wrongContainer, "fileIds");

        Map<String, Object> wrongEntryType = validVault();
        wrongEntryType.put("fileIds", List.of(UUID.fromString(FILE_ID)));
        rejects("vault_item", null, wrongEntryType, "fileIds");

        for (String value : List.of(
                "not-a-uuid",
                "1-1-1-1-1",
                "{" + FILE_ID + "}",
                " " + FILE_ID,
                FILE_ID + " ")) {
            Map<String, Object> invalid = validVault();
            invalid.put("fileIds", List.of(value));
            rejects("vault_item", null, invalid, "fileIds");
        }

        Map<String, Object> duplicate = validVault();
        duplicate.put("fileIds", List.of(FILE_ID, FILE_ID.toUpperCase()));
        rejects("vault_item", null, duplicate, "fileIds");
    }

    @Test
    void canonicalizesOnlyDeclaredVaultLabelsAndKeepsUnknownGenericFields() {
        Map<String, Object> data = validVault();
        data.put("title", "  Annual report  ");
        data.put("provider", "  Clinic  ");
        data.put("notes", "  keep spacing  ");
        data.put("tags", List.of("  bloodwork ", " 2026 "));
        data.put("futureCompatibleField", Map.of("enabled", true));

        accepts("vault_item", LocalDate.of(2026, 3, 12), data);

        assertEquals("Annual report", data.get("title"));
        assertEquals("  Clinic  ", data.get("provider"));
        assertEquals("  keep spacing  ", data.get("notes"));
        assertEquals(List.of("bloodwork", "2026"), data.get("tags"));
        assertEquals(Map.of("enabled", true), data.get("futureCompatibleField"));
    }

    @Test
    void preservesDirectPrePhaseEightRecordValidatorDispatch() {
        accepts("period", LocalDate.of(2026, 3, 12), mutable(
                "start", "2026-03-12", "end", "2026-03-13"));
        rejects("period", LocalDate.of(2026, 3, 12), mutable(
                "start", "2026-03-12", "end", "2026-03-11"), "data.end");

        accepts("lab_result", LocalDate.of(2026, 3, 12), mutable(
                "test", "alt", "value", 22.5, "unit", "U/L"));
        rejects("lab_result", LocalDate.of(2026, 3, 12), mutable(
                "test", "ALT", "value", 22.5, "unit", "U/L"), "test");

        accepts("appointment", LocalDate.of(2026, 3, 12), mutable(
                "doctor", "Dr Bloom", "time", "09:30", "kind", "checkup"));
        rejects("appointment", LocalDate.of(2026, 3, 12), mutable(
                "doctor", "Dr Bloom", "kind", "consultation"), "kind");

        accepts("health_note", LocalDate.of(2026, 3, 12), mutable(
                "hub", "pcos", "title", "Question", "body", "Details"));
        rejects("health_note", LocalDate.of(2026, 3, 12), mutable(
                "hub", "general", "title", "Question", "body", "Details"), "hub");
    }

    @Test
    void preservesLifeWellbeingAndUnknownFallbackDispatch() {
        accepts("note", null, mutable("kind", "text", "body", "unchanged"));
        rejects("note", null, mutable("kind", "text"), "note needs");

        accepts("mood_log", LocalDate.of(2026, 3, 12), mutable(
                "mood", "calm", "intensity", 3));
        rejects("mood_log", LocalDate.of(2026, 3, 12), mutable(
                "mood", "unknown", "intensity", 3), "mood");

        accepts("something_else", null, mutable("unknown", true));
    }

    private static Map<String, Object> validVault() {
        return mutable(
                "title", "Document",
                "category", "report",
                "favorite", false,
                "archived", false,
                "fileIds", List.of(FILE_ID));
    }

    private static List<String> uniqueIds(int count) {
        List<String> ids = new ArrayList<>();
        for (int index = 1; index <= count; index++) {
            ids.add(new UUID(0L, index).toString());
        }
        return ids;
    }

    private static List<String> numberedTags(int count) {
        List<String> tags = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            tags.add("tag-" + index);
        }
        return tags;
    }

    private static void accepts(
            String type, LocalDate date, Map<String, Object> data) {
        assertDoesNotThrow(() -> RecordRules.check(type, date, data));
    }

    private static void rejects(
            String type, LocalDate date, Map<String, Object> data, String field) {
        ResponseStatusException error = assertThrows(
                ResponseStatusException.class,
                () -> RecordRules.check(type, date, data));
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        assertNotNull(error.getReason());
        assertTrue(error.getReason().contains(field), error::getReason);
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new HashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }
}
