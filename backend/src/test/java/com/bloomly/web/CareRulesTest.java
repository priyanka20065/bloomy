package com.bloomly.web;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class CareRulesTest {
    private static final LocalDate RECORD_DATE = LocalDate.of(2026, 3, 12);
    private static final String MEDICINE_ID = "123e4567-e89b-12d3-a456-426614174000";

    @Test
    void acceptsAndCanonicalizesUpperBoundaryScheduledMedicine() {
        Map<String, Object> data = validScheduledMedicine();
        data.put("name", "  " + "n".repeat(120) + "  ");
        data.put("times", List.of(
                "23:59", "00:00", "12:30", "08:00", "06:45", "18:15",
                "01:05", "05:20", "09:10", "11:11", "15:40", "20:00"));
        data.put("weekdays", List.of(6, 5, 4, 3, 2, 1, 0));
        data.put("endDate", "2026-03-12");
        data.put("prescribingClinician", "c".repeat(120));
        data.put("reason", "r".repeat(500));
        data.put("note", "n".repeat(2000));

        accepts("medicine", RECORD_DATE, data);

        assertEquals("n".repeat(120), data.get("name"));
        assertEquals(List.of(
                "00:00", "01:05", "05:20", "06:45", "08:00", "09:10",
                "11:11", "12:30", "15:40", "18:15", "20:00", "23:59"),
                data.get("times"));
        assertEquals(List.of(0, 1, 2, 3, 4, 5, 6), data.get("weekdays"));
    }

    @Test
    void acceptsMinimalScheduledAndAsNeededMedicineVariants() {
        Map<String, Object> scheduled = validScheduledMedicine();
        scheduled.put("name", "  x  ");
        scheduled.put("times", List.of("00:00"));
        scheduled.put("weekdays", List.of(0));
        accepts("medicine", null, scheduled);
        assertEquals("x", scheduled.get("name"));

        Map<String, Object> asNeeded = validAsNeededMedicine();
        asNeeded.put("kind", "supplement");
        asNeeded.put("status", "archived");
        accepts("medicine", RECORD_DATE, asNeeded);

        Map<String, Object> noStartDate = validScheduledMedicine();
        noStartDate.put("endDate", "1900-01-01");
        accepts("medicine", null, noStartDate);
    }

    @ParameterizedTest(name = "missing medicine field {0} is rejected by name")
    @ValueSource(strings = {"name", "kind", "scheduleMode", "status"})
    void rejectsMissingRequiredMedicineFieldsByName(String field) {
        Map<String, Object> data = validScheduledMedicine();
        data.remove(field);

        rejects("medicine", RECORD_DATE, data, field);
    }

    @Test
    void rejectsMalformedMedicineRequiredFieldTypesByName() {
        Object[][] malformed = {
                {"name", 12},
                {"kind", true},
                {"scheduleMode", List.of("scheduled")},
                {"status", 1}
        };

        for (Object[] fixture : malformed) {
            Map<String, Object> data = validScheduledMedicine();
            String field = (String) fixture[0];
            data.put(field, fixture[1]);
            rejects("medicine", RECORD_DATE, data, field);
        }
    }

    @Test
    void enforcesTrimmedMedicineNameBounds() {
        Map<String, Object> oneCharacter = validScheduledMedicine();
        oneCharacter.put("name", "  a  ");
        accepts("medicine", RECORD_DATE, oneCharacter);
        assertEquals("a", oneCharacter.get("name"));

        Map<String, Object> exactMaximum = validScheduledMedicine();
        exactMaximum.put("name", "  " + "x".repeat(120) + "  ");
        accepts("medicine", RECORD_DATE, exactMaximum);
        assertEquals("x".repeat(120), exactMaximum.get("name"));

        Map<String, Object> blank = validScheduledMedicine();
        blank.put("name", " \t ");
        rejects("medicine", RECORD_DATE, blank, "name");

        Map<String, Object> tooLong = validScheduledMedicine();
        tooLong.put("name", "x".repeat(121));
        rejects("medicine", RECORD_DATE, tooLong, "name");
    }

    @Test
    void acceptsExactMedicineEnumsAndRejectsOtherValues() {
        Map<String, Object> supplement = validScheduledMedicine();
        supplement.put("kind", "supplement");
        accepts("medicine", RECORD_DATE, supplement);

        Map<String, Object> archived = validScheduledMedicine();
        archived.put("status", "archived");
        accepts("medicine", RECORD_DATE, archived);

        Map<String, Object> wrongKind = validScheduledMedicine();
        wrongKind.put("kind", "Medicine");
        rejects("medicine", RECORD_DATE, wrongKind, "kind");

        Map<String, Object> wrongMode = validScheduledMedicine();
        wrongMode.put("scheduleMode", "as-needed");
        rejects("medicine", RECORD_DATE, wrongMode, "scheduleMode");

        Map<String, Object> wrongStatus = validScheduledMedicine();
        wrongStatus.put("status", "paused");
        rejects("medicine", RECORD_DATE, wrongStatus, "status");
    }

    @Test
    void enforcesScheduledTimesShapeBoundsUniquenessAndSorting() {
        Map<String, Object> oneTime = validScheduledMedicine();
        oneTime.put("times", List.of("23:59"));
        accepts("medicine", RECORD_DATE, oneTime);

        Map<String, Object> twelveTimes = validScheduledMedicine();
        twelveTimes.put("times", hourTimes(12));
        accepts("medicine", RECORD_DATE, twelveTimes);

        Map<String, Object> missing = validScheduledMedicine();
        missing.remove("times");
        rejects("medicine", RECORD_DATE, missing, "times");

        Map<String, Object> nullTimes = validScheduledMedicine();
        nullTimes.put("times", null);
        rejects("medicine", RECORD_DATE, nullTimes, "times");

        Map<String, Object> wrongContainer = validScheduledMedicine();
        wrongContainer.put("times", "08:00");
        rejects("medicine", RECORD_DATE, wrongContainer, "times");

        Map<String, Object> empty = validScheduledMedicine();
        empty.put("times", List.of());
        rejects("medicine", RECORD_DATE, empty, "times");

        Map<String, Object> thirteenTimes = validScheduledMedicine();
        thirteenTimes.put("times", hourTimes(13));
        rejects("medicine", RECORD_DATE, thirteenTimes, "times");

        Map<String, Object> malformedEntry = validScheduledMedicine();
        malformedEntry.put("times", List.of("08:00", 9));
        rejects("medicine", RECORD_DATE, malformedEntry, "times");

        for (String malformed : List.of("8:00", "24:00", "12:60")) {
            Map<String, Object> data = validScheduledMedicine();
            data.put("times", List.of(malformed));
            rejects("medicine", RECORD_DATE, data, "times");
        }

        Map<String, Object> duplicate = validScheduledMedicine();
        duplicate.put("times", List.of("08:00", "08:00"));
        rejects("medicine", RECORD_DATE, duplicate, "times");

        Map<String, Object> unsorted = validScheduledMedicine();
        unsorted.put("times", List.of("23:59", "00:00", "12:00"));
        accepts("medicine", RECORD_DATE, unsorted);
        assertEquals(List.of("00:00", "12:00", "23:59"), unsorted.get("times"));
    }

    @Test
    void requiresAsNeededMedicineTimesToBeOmitted() {
        accepts("medicine", RECORD_DATE, validAsNeededMedicine());

        Map<String, Object> withTimes = validAsNeededMedicine();
        withTimes.put("times", List.of("08:00"));
        rejects("medicine", RECORD_DATE, withTimes, "times");

        Map<String, Object> withNullTimes = validAsNeededMedicine();
        withNullTimes.put("times", null);
        rejects("medicine", RECORD_DATE, withNullTimes, "times");
    }

    @Test
    void enforcesWeekdayShapeBoundsUniquenessAndSorting() {
        accepts("medicine", RECORD_DATE, validScheduledMedicine());

        Map<String, Object> oneDay = validScheduledMedicine();
        oneDay.put("weekdays", List.of(0));
        accepts("medicine", RECORD_DATE, oneDay);

        Map<String, Object> sevenDays = validScheduledMedicine();
        sevenDays.put("weekdays", List.of(6, 0, 5, 1, 4, 2, 3));
        accepts("medicine", RECORD_DATE, sevenDays);
        assertEquals(List.of(0, 1, 2, 3, 4, 5, 6), sevenDays.get("weekdays"));

        Map<String, Object> integralNumbers = validScheduledMedicine();
        integralNumbers.put("weekdays", List.of(6.0, 0.0));
        accepts("medicine", RECORD_DATE, integralNumbers);
        assertEquals(List.of(0, 6), integralNumbers.get("weekdays"));

        Object[] malformedValues = {
                "weekdays",
                List.of(),
                List.of(0, 1, 2, 3, 4, 5, 6, 7),
                List.of(-1),
                List.of(7),
                List.of(1.5),
                List.of("1"),
                List.of(1, 1)
        };
        for (Object value : malformedValues) {
            Map<String, Object> data = validScheduledMedicine();
            data.put("weekdays", value);
            rejects("medicine", RECORD_DATE, data, "weekdays");
        }
    }

    @Test
    void enforcesMedicineEndDateFormatAndStartRelationship() {
        Map<String, Object> leapDate = validScheduledMedicine();
        leapDate.put("endDate", "2028-02-29");
        accepts("medicine", RECORD_DATE, leapDate);

        Map<String, Object> sameDate = validScheduledMedicine();
        sameDate.put("endDate", "2026-03-12");
        accepts("medicine", RECORD_DATE, sameDate);

        Map<String, Object> laterDate = validScheduledMedicine();
        laterDate.put("endDate", "2026-03-13");
        accepts("medicine", RECORD_DATE, laterDate);

        Object[] malformedValues = {20260312, "2026-3-12", "2026-02-29"};
        for (Object value : malformedValues) {
            Map<String, Object> data = validScheduledMedicine();
            data.put("endDate", value);
            rejects("medicine", RECORD_DATE, data, "endDate");
        }

        Map<String, Object> beforeStart = validScheduledMedicine();
        beforeStart.put("endDate", "2026-03-11");
        rejects("medicine", RECORD_DATE, beforeStart, "endDate");
    }

    @Test
    void enforcesEveryOptionalMedicineTextBoundaryAndType() {
        Object[][] fields = {
                {"prescribingClinician", 120},
                {"reason", 500},
                {"note", 2000}
        };

        for (Object[] fixture : fields) {
            String field = (String) fixture[0];
            int maximum = (int) fixture[1];

            Map<String, Object> exactMaximum = validScheduledMedicine();
            exactMaximum.put(field, "x".repeat(maximum));
            accepts("medicine", RECORD_DATE, exactMaximum);

            Map<String, Object> tooLong = validScheduledMedicine();
            tooLong.put(field, "x".repeat(maximum + 1));
            rejects("medicine", RECORD_DATE, tooLong, field);

            Map<String, Object> wrongType = validScheduledMedicine();
            wrongType.put(field, List.of("text"));
            rejects("medicine", RECORD_DATE, wrongType, field);
        }
    }

    @Test
    void preservesOptionalMedicineContentAndUnknownGenericFields() {
        Map<String, Object> data = validScheduledMedicine();
        data.put("prescribingClinician", "  Dr. Bloom  ");
        data.put("reason", "  user spacing  ");
        data.put("note", "  keep this exactly  ");
        data.put("futureCompatibleField", Map.of("enabled", true));

        accepts("medicine", RECORD_DATE, data);

        assertEquals("  Dr. Bloom  ", data.get("prescribingClinician"));
        assertEquals("  user spacing  ", data.get("reason"));
        assertEquals("  keep this exactly  ", data.get("note"));
        assertEquals(Map.of("enabled", true), data.get("futureCompatibleField"));
    }

    @ParameterizedTest(name = "prohibited medicine field {0} is rejected by name")
    @ValueSource(strings = {
            "dose", "dosage", "strength", "amount", "quantity", "doseUnit", "amountUnit"
    })
    void rejectsEveryProhibitedMedicineFieldByName(String field) {
        Map<String, Object> data = validScheduledMedicine();
        data.put(field, null);

        rejects("medicine", RECORD_DATE, data, field);
    }

    @Test
    void acceptsCompleteAndMinimalMedicineLogBoundaryFixtures() {
        Map<String, Object> complete = validMedicineLog();
        complete.put("medicineId", MEDICINE_ID.toUpperCase());
        complete.put("scheduledTime", "00:00");
        complete.put("note", "n".repeat(1000));
        accepts("medicine_log", RECORD_DATE, complete);

        Map<String, Object> otherBoundaries = validMedicineLog();
        otherBoundaries.put("scheduledTime", "23:59");
        otherBoundaries.put("status", "skipped");
        otherBoundaries.put("loggedAt", "2026-03-12T10:15:30.123+02:00");
        accepts("medicine_log", RECORD_DATE, otherBoundaries);

        // Whether scheduledTime is required depends on the referenced medicine and is checked by CareIntegrity.
        Map<String, Object> minimalStaticShape = validMedicineLog();
        minimalStaticShape.remove("scheduledTime");
        minimalStaticShape.remove("note");
        accepts("medicine_log", RECORD_DATE, minimalStaticShape);
    }

    @Test
    void requiresMedicineLogRecordDateByName() {
        rejects("medicine_log", null, validMedicineLog(), "date");
    }

    @Test
    void requiresCanonicalMedicineIdUuidByName() {
        Map<String, Object> missing = validMedicineLog();
        missing.remove("medicineId");
        rejects("medicine_log", RECORD_DATE, missing, "medicineId");

        for (Object value : List.of(42, "not-a-uuid", "1-1-1-1-1")) {
            Map<String, Object> data = validMedicineLog();
            data.put("medicineId", value);
            rejects("medicine_log", RECORD_DATE, data, "medicineId");
        }
    }

    @Test
    void enforcesOptionalMedicineLogScheduledTimeFormatAndType() {
        Map<String, Object> omitted = validMedicineLog();
        omitted.remove("scheduledTime");
        accepts("medicine_log", RECORD_DATE, omitted);

        for (String value : List.of("00:00", "23:59")) {
            Map<String, Object> data = validMedicineLog();
            data.put("scheduledTime", value);
            accepts("medicine_log", RECORD_DATE, data);
        }

        for (Object value : List.of(900, "9:00", "24:00", "12:60")) {
            Map<String, Object> data = validMedicineLog();
            data.put("scheduledTime", value);
            rejects("medicine_log", RECORD_DATE, data, "scheduledTime");
        }
    }

    @Test
    void enforcesExactMedicineLogStatusEnum() {
        for (String value : List.of("taken", "skipped")) {
            Map<String, Object> data = validMedicineLog();
            data.put("status", value);
            accepts("medicine_log", RECORD_DATE, data);
        }

        Map<String, Object> missing = validMedicineLog();
        missing.remove("status");
        rejects("medicine_log", RECORD_DATE, missing, "status");

        for (Object value : List.of("Taken", "missed", true)) {
            Map<String, Object> data = validMedicineLog();
            data.put("status", value);
            rejects("medicine_log", RECORD_DATE, data, "status");
        }
    }

    @Test
    void requiresIsoInstantLoggedAtByName() {
        for (String value : List.of(
                "1970-01-01T00:00:00Z",
                "2026-03-12T10:15:30.123456Z",
                "2026-03-12T10:15:30+02:00")) {
            Map<String, Object> data = validMedicineLog();
            data.put("loggedAt", value);
            accepts("medicine_log", RECORD_DATE, data);
        }

        Map<String, Object> missing = validMedicineLog();
        missing.remove("loggedAt");
        rejects("medicine_log", RECORD_DATE, missing, "loggedAt");

        for (Object value : List.of(
                0,
                "2026-03-12",
                "2026-03-12T10:15:30",
                "2026-02-30T10:15:30Z")) {
            Map<String, Object> data = validMedicineLog();
            data.put("loggedAt", value);
            rejects("medicine_log", RECORD_DATE, data, "loggedAt");
        }
    }

    @Test
    void enforcesMedicineLogNoteBoundaryTypeAndContentPreservation() {
        Map<String, Object> exactMaximum = validMedicineLog();
        exactMaximum.put("note", "n".repeat(1000));
        accepts("medicine_log", RECORD_DATE, exactMaximum);

        Map<String, Object> preserved = validMedicineLog();
        preserved.put("note", "  user-entered spacing  ");
        preserved.put("futureCompatibleField", List.of("kept"));
        accepts("medicine_log", RECORD_DATE, preserved);
        assertEquals("  user-entered spacing  ", preserved.get("note"));
        assertEquals(List.of("kept"), preserved.get("futureCompatibleField"));

        Map<String, Object> tooLong = validMedicineLog();
        tooLong.put("note", "n".repeat(1001));
        rejects("medicine_log", RECORD_DATE, tooLong, "note");

        Map<String, Object> wrongType = validMedicineLog();
        wrongType.put("note", Map.of("text", "note"));
        rejects("medicine_log", RECORD_DATE, wrongType, "note");
    }

    @Test
    void acceptsCompleteMedicalHistoryBoundaryFixtureAndCanonicalizesDocumentedFields() {
        Map<String, Object> data = validMedicalHistory("allergy");
        data.put("title", "  " + "t".repeat(160) + "  ");
        data.put("status", "unknown");
        data.put("year", RECORD_DATE.getYear());
        data.put("dateUncertain", true);
        data.put("clinician", "c".repeat(120));
        data.put("place", "p".repeat(200));
        data.put("notes", "n".repeat(5000));
        data.put("tags", List.of("  first tag  ", "second tag"));
        data.put("archived", true);
        data.put("source", "profile_import");
        data.put("reaction", "r".repeat(1000));
        data.put("severity", "severe");
        data.put("futureCompatibleField", Map.of("kept", true));

        accepts("medical_history", null, data);

        assertEquals("t".repeat(160), data.get("title"));
        assertEquals(List.of("first tag", "second tag"), data.get("tags"));
        assertEquals("n".repeat(5000), data.get("notes"));
        assertEquals("r".repeat(1000), data.get("reaction"));
        assertEquals(Map.of("kept", true), data.get("futureCompatibleField"));
    }

    @Test
    void acceptsEveryMedicalHistoryKind() {
        for (String kind : List.of(
                "condition", "allergy", "procedure", "surgery", "hospitalization",
                "vaccination", "injury", "family_history", "other")) {
            accepts("medical_history", null, validMedicalHistory(kind));
        }
    }

    @Test
    void rejectsMissingMalformedAndUnknownMedicalHistoryKindsByName() {
        Map<String, Object> missing = validMedicalHistory("condition");
        missing.remove("kind");
        rejects("medical_history", null, missing, "kind");

        Map<String, Object> explicitNull = validMedicalHistory("condition");
        explicitNull.put("kind", null);
        rejects("medical_history", null, explicitNull, "kind");

        for (Object value : List.of("Condition", "diagnosis", 1, List.of("allergy"))) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("kind", value);
            rejects("medical_history", null, data, "kind");
        }
    }

    @Test
    void enforcesTrimmedMedicalHistoryTitleBoundsAndType() {
        Map<String, Object> oneCharacter = validMedicalHistory("condition");
        oneCharacter.put("title", "  a  ");
        accepts("medical_history", null, oneCharacter);
        assertEquals("a", oneCharacter.get("title"));

        Map<String, Object> exactMaximum = validMedicalHistory("condition");
        exactMaximum.put("title", "  " + "x".repeat(160) + "  ");
        accepts("medical_history", null, exactMaximum);
        assertEquals("x".repeat(160), exactMaximum.get("title"));

        Map<String, Object> missing = validMedicalHistory("condition");
        missing.remove("title");
        rejects("medical_history", null, missing, "title");

        Map<String, Object> explicitNull = validMedicalHistory("condition");
        explicitNull.put("title", null);
        rejects("medical_history", null, explicitNull, "title");

        Map<String, Object> wrongType = validMedicalHistory("condition");
        wrongType.put("title", 12);
        rejects("medical_history", null, wrongType, "title");

        Map<String, Object> blank = validMedicalHistory("condition");
        blank.put("title", " \t ");
        rejects("medical_history", null, blank, "title");

        Map<String, Object> tooLong = validMedicalHistory("condition");
        tooLong.put("title", "x".repeat(161));
        rejects("medical_history", null, tooLong, "title");
    }

    @Test
    void acceptsEveryOptionalMedicalHistoryStatusAndRejectsInvalidValuesByName() {
        Map<String, Object> omitted = validMedicalHistory("condition");
        omitted.remove("status");
        accepts("medical_history", null, omitted);

        for (String status : List.of("active", "resolved", "ongoing", "unknown")) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("status", status);
            accepts("medical_history", null, data);
        }

        for (Object value : List.of("Active", "inactive", 1, List.of("active"))) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("status", value);
            rejects("medical_history", null, data, "status");
        }
    }

    @Test
    void acceptsExactDateOrYearAndRejectsTheirCombinationByYearName() {
        Map<String, Object> exactDate = validMedicalHistory("procedure");
        accepts("medical_history", RECORD_DATE, exactDate);

        Map<String, Object> lowerBoundYear = validMedicalHistory("procedure");
        lowerBoundYear.put("year", 1000);
        accepts("medical_history", null, lowerBoundYear);

        Map<String, Object> currentYear = validMedicalHistory("procedure");
        currentYear.put("year", RECORD_DATE.getYear());
        accepts("medical_history", null, currentYear);

        Map<String, Object> both = validMedicalHistory("procedure");
        both.put("year", RECORD_DATE.getYear());
        rejects("medical_history", RECORD_DATE, both, "year");
    }

    @Test
    void enforcesMedicalHistoryYearWholeNumberAndStaticLowerBound() {
        Map<String, Object> integralDouble = validMedicalHistory("vaccination");
        integralDouble.put("year", 1000.0);
        accepts("medical_history", null, integralDouble);

        for (Object value : List.of(
                999, 1000.5, "2026", true, Double.NaN, Double.POSITIVE_INFINITY)) {
            Map<String, Object> data = validMedicalHistory("vaccination");
            data.put("year", value);
            rejects("medical_history", null, data, "year");
        }
    }

    @Test
    void enforcesMedicalHistoryDateUncertainTypeAndDateRelationship() {
        Map<String, Object> omitted = validMedicalHistory("injury");
        omitted.remove("dateUncertain");
        accepts("medical_history", null, omitted);

        Map<String, Object> certainWithoutDate = validMedicalHistory("injury");
        certainWithoutDate.put("dateUncertain", false);
        accepts("medical_history", null, certainWithoutDate);

        Map<String, Object> uncertainExactDate = validMedicalHistory("injury");
        uncertainExactDate.put("dateUncertain", true);
        accepts("medical_history", RECORD_DATE, uncertainExactDate);

        Map<String, Object> uncertainYear = validMedicalHistory("injury");
        uncertainYear.put("year", 1000);
        uncertainYear.put("dateUncertain", true);
        accepts("medical_history", null, uncertainYear);

        Map<String, Object> uncertainUndated = validMedicalHistory("injury");
        uncertainUndated.put("dateUncertain", true);
        rejects("medical_history", null, uncertainUndated, "dateUncertain");

        for (Object value : List.of("true", 1, List.of(true))) {
            Map<String, Object> data = validMedicalHistory("injury");
            data.put("dateUncertain", value);
            rejects("medical_history", RECORD_DATE, data, "dateUncertain");
        }
    }

    @Test
    void enforcesOptionalMedicalHistoryTextLimitsTypesAndContentPreservation() {
        Object[][] fields = {
                {"clinician", 120},
                {"place", 200},
                {"notes", 5000}
        };

        for (Object[] fixture : fields) {
            String field = (String) fixture[0];
            int maximum = (int) fixture[1];

            Map<String, Object> empty = validMedicalHistory("condition");
            empty.put(field, "");
            accepts("medical_history", null, empty);

            Map<String, Object> exactMaximum = validMedicalHistory("condition");
            exactMaximum.put(field, "x".repeat(maximum));
            accepts("medical_history", null, exactMaximum);

            Map<String, Object> preserved = validMedicalHistory("condition");
            preserved.put(field, "  user-entered spacing  ");
            accepts("medical_history", null, preserved);
            assertEquals("  user-entered spacing  ", preserved.get(field));

            Map<String, Object> tooLong = validMedicalHistory("condition");
            tooLong.put(field, "x".repeat(maximum + 1));
            rejects("medical_history", null, tooLong, field);

            Map<String, Object> wrongType = validMedicalHistory("condition");
            wrongType.put(field, List.of("text"));
            rejects("medical_history", null, wrongType, field);
        }
    }

    @Test
    void canonicalizesAndValidatesMedicalHistoryTags() {
        Map<String, Object> omitted = validMedicalHistory("other");
        accepts("medical_history", null, omitted);

        Map<String, Object> empty = validMedicalHistory("other");
        empty.put("tags", List.of());
        accepts("medical_history", null, empty);

        List<String> rawTags = new ArrayList<>();
        List<String> canonicalTags = new ArrayList<>();
        rawTags.add("  " + "x".repeat(30) + "  ");
        canonicalTags.add("x".repeat(30));
        for (int index = 1; index < 12; index++) {
            rawTags.add("  tag-" + index + "  ");
            canonicalTags.add("tag-" + index);
        }
        Map<String, Object> twelveTags = validMedicalHistory("other");
        twelveTags.put("tags", rawTags);
        accepts("medical_history", null, twelveTags);
        assertEquals(canonicalTags, twelveTags.get("tags"));

        Map<String, Object> wrongContainer = validMedicalHistory("other");
        wrongContainer.put("tags", "tag");
        rejects("medical_history", null, wrongContainer, "tags");

        Map<String, Object> thirteenTags = validMedicalHistory("other");
        thirteenTags.put("tags", numberedTags(13));
        rejects("medical_history", null, thirteenTags, "tags");

        Map<String, Object> wrongEntryType = validMedicalHistory("other");
        wrongEntryType.put("tags", List.of("valid", 2));
        rejects("medical_history", null, wrongEntryType, "tags");

        Map<String, Object> blankEntry = validMedicalHistory("other");
        blankEntry.put("tags", List.of(" \t "));
        rejects("medical_history", null, blankEntry, "tags");

        Map<String, Object> longEntry = validMedicalHistory("other");
        longEntry.put("tags", List.of("x".repeat(31)));
        rejects("medical_history", null, longEntry, "tags");

        Map<String, Object> duplicateAfterTrim = validMedicalHistory("other");
        duplicateAfterTrim.put("tags", List.of("repeat", "  repeat  "));
        rejects("medical_history", null, duplicateAfterTrim, "tags");
    }

    @Test
    void requiresMedicalHistoryArchivedBooleanByName() {
        for (boolean archived : List.of(false, true)) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("archived", archived);
            accepts("medical_history", null, data);
        }

        Map<String, Object> missing = validMedicalHistory("condition");
        missing.remove("archived");
        rejects("medical_history", null, missing, "archived");

        Map<String, Object> explicitNull = validMedicalHistory("condition");
        explicitNull.put("archived", null);
        rejects("medical_history", null, explicitNull, "archived");

        for (Object value : List.of("false", 0, List.of(false))) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("archived", value);
            rejects("medical_history", null, data, "archived");
        }
    }

    @Test
    void acceptsExactMedicalHistorySourcesAndRejectsInvalidValuesByName() {
        for (String source : List.of("user_entered", "profile_import")) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("source", source);
            accepts("medical_history", null, data);
        }

        Map<String, Object> missing = validMedicalHistory("condition");
        missing.remove("source");
        rejects("medical_history", null, missing, "source");

        Map<String, Object> explicitNull = validMedicalHistory("condition");
        explicitNull.put("source", null);
        rejects("medical_history", null, explicitNull, "source");

        for (Object value : List.of("User_entered", "manual", 1)) {
            Map<String, Object> data = validMedicalHistory("condition");
            data.put("source", value);
            rejects("medical_history", null, data, "source");
        }
    }

    @Test
    void enforcesAllergyReactionAndSeverityContracts() {
        Map<String, Object> omitted = validMedicalHistory("allergy");
        accepts("medical_history", null, omitted);

        Map<String, Object> emptyReaction = validMedicalHistory("allergy");
        emptyReaction.put("reaction", "");
        accepts("medical_history", null, emptyReaction);

        Map<String, Object> exactReactionMaximum = validMedicalHistory("allergy");
        exactReactionMaximum.put("reaction", "r".repeat(1000));
        accepts("medical_history", null, exactReactionMaximum);

        Map<String, Object> preservedReaction = validMedicalHistory("allergy");
        preservedReaction.put("reaction", "  user-entered reaction  ");
        accepts("medical_history", null, preservedReaction);
        assertEquals("  user-entered reaction  ", preservedReaction.get("reaction"));

        Map<String, Object> longReaction = validMedicalHistory("allergy");
        longReaction.put("reaction", "r".repeat(1001));
        rejects("medical_history", null, longReaction, "reaction");

        Map<String, Object> malformedReaction = validMedicalHistory("allergy");
        malformedReaction.put("reaction", List.of("rash"));
        rejects("medical_history", null, malformedReaction, "reaction");

        for (String severity : List.of("mild", "moderate", "severe", "unknown")) {
            Map<String, Object> data = validMedicalHistory("allergy");
            data.put("severity", severity);
            accepts("medical_history", null, data);
        }

        for (Object value : List.of("Mild", "critical", 1, List.of("mild"))) {
            Map<String, Object> data = validMedicalHistory("allergy");
            data.put("severity", value);
            rejects("medical_history", null, data, "severity");
        }
    }

    @Test
    void rejectsAllergyOnlyFieldsForEveryOtherKindWithNamedErrors() {
        for (String kind : List.of(
                "condition", "procedure", "surgery", "hospitalization",
                "vaccination", "injury", "family_history", "other")) {
            Map<String, Object> reaction = validMedicalHistory(kind);
            reaction.put("reaction", "rash");
            rejects("medical_history", null, reaction, "reaction");

            Map<String, Object> severity = validMedicalHistory(kind);
            severity.put("severity", "mild");
            rejects("medical_history", null, severity, "severity");
        }

        Map<String, Object> nullReaction = validMedicalHistory("condition");
        nullReaction.put("reaction", null);
        rejects("medical_history", null, nullReaction, "reaction");

        Map<String, Object> nullSeverity = validMedicalHistory("condition");
        nullSeverity.put("severity", null);
        rejects("medical_history", null, nullSeverity, "severity");
    }

    private static Map<String, Object> validScheduledMedicine() {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("name", "Daily medicine");
        data.put("kind", "medicine");
        data.put("scheduleMode", "scheduled");
        data.put("times", List.of("08:00"));
        data.put("status", "active");
        return data;
    }

    private static Map<String, Object> validAsNeededMedicine() {
        Map<String, Object> data = validScheduledMedicine();
        data.put("scheduleMode", "as_needed");
        data.remove("times");
        return data;
    }

    private static Map<String, Object> validMedicineLog() {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("medicineId", MEDICINE_ID);
        data.put("scheduledTime", "08:00");
        data.put("status", "taken");
        data.put("loggedAt", "2026-03-12T08:00:00Z");
        return data;
    }

    private static Map<String, Object> validMedicalHistory(String kind) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("kind", kind);
        data.put("title", "History item");
        data.put("status", "active");
        data.put("archived", false);
        data.put("source", "user_entered");
        return data;
    }

    private static List<String> numberedTags(int count) {
        List<String> result = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            result.add("tag-" + index);
        }
        return result;
    }

    private static List<String> hourTimes(int count) {
        List<String> result = new ArrayList<>();
        for (int hour = count - 1; hour >= 0; hour--) {
            result.add("%02d:00".formatted(hour));
        }
        return result;
    }

    private static void accepts(String type, LocalDate date, Map<String, Object> data) {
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
}
