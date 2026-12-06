package com.bloomly.web;

import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.same;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class RecordControllerCareTest {

    private final UUID userId = UUID.randomUUID();
    private final UsernamePasswordAuthenticationToken auth =
            new UsernamePasswordAuthenticationToken(userId, null);

    private RecRepository records;
    private CareIntegrity careIntegrity;
    private RecordController controller;

    @BeforeEach
    void setUp() {
        records = mock(RecRepository.class);
        careIntegrity = mock(CareIntegrity.class);
        when(records.saveAndFlush(any(Rec.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(records.save(any(Rec.class))).thenAnswer(invocation -> invocation.getArgument(0));
        controller = new RecordController(records, new ObjectMapper(), careIntegrity);
    }

    @Test
    void createParsesOffsetAndPassesItThroughTheSharedCarePath() {
        LocalDate date = LocalDate.of(2026, 1, 1);
        Map<String, Object> data = validHistory("Created");

        controller.create(
                auth,
                "medical_history",
                "-840",
                new Dto.RecordIn(null, date, data));

        verify(careIntegrity).validate(
                eq(userId), eq("medical_history"), eq(date), same(data), isNull(), eq(-840));
    }

    @Test
    void updatePassesTheCurrentRecordIdAndParsedOffset() {
        LocalDate date = LocalDate.of(2026, 1, 2);
        Rec existing = record("medical_history", validHistory("Before"));
        when(records.findByIdAndUserId(existing.getId(), userId)).thenReturn(Optional.of(existing));
        Map<String, Object> updated = validHistory("After");

        controller.update(
                auth,
                "medical_history",
                existing.getId(),
                "330",
                new Dto.RecordIn(null, date, updated));

        verify(careIntegrity).validate(
                eq(userId), eq("medical_history"), eq(date), same(updated),
                eq(existing.getId()), eq(330));
    }

    @Test
    void syncPassesOneParsedOffsetToEveryCareItem() {
        LocalDate firstDate = LocalDate.of(2026, 1, 3);
        LocalDate secondDate = LocalDate.of(2026, 1, 4);
        Map<String, Object> first = validHistory("First");
        Map<String, Object> second = validHistory("Second");
        Dto.SyncRequest request = new Dto.SyncRequest(List.of(
                new Dto.SyncItem("medical_history", null, firstDate, first),
                new Dto.SyncItem("medical_history", null, secondDate, second)));

        controller.sync(auth, "840", request);

        verify(careIntegrity).validate(
                eq(userId), eq("medical_history"), eq(firstDate), same(first), isNull(), eq(840));
        verify(careIntegrity).validate(
                eq(userId), eq("medical_history"), eq(secondDate), same(second), isNull(), eq(840));
    }

    @Test
    void omittedHeaderPreservesTheNullOffsetForUtcFallback() {
        LocalDate date = LocalDate.of(2026, 1, 1);
        Map<String, Object> data = validHistory("UTC fallback");

        controller.create(
                auth,
                "medical_history",
                null,
                new Dto.RecordIn(null, date, data));

        verify(careIntegrity).validate(
                eq(userId), eq("medical_history"), eq(date), same(data), isNull(), isNull());
    }

    @Test
    void malformedAndOutOfRangeHeadersReturnNamedBadRequestsOnEveryWriteEndpoint() {
        Dto.RecordIn input = new Dto.RecordIn(null, null, validHistory("Invalid offset"));

        assertHeaderError(() -> controller.create(auth, "medical_history", "not-a-number", input));
        assertHeaderError(() -> controller.update(
                auth, "medical_history", UUID.randomUUID(), "841", input));
        assertHeaderError(() -> controller.sync(
                auth,
                "-841",
                new Dto.SyncRequest(List.of(new Dto.SyncItem(
                        "medical_history", null, null, validHistory("Sync"))))));
        verifyNoInteractions(careIntegrity);
    }

    @Test
    void staticCareRulesRunBeforeIntegrityValidation() {
        Map<String, Object> missingTitle = validHistory("Ignored");
        missingTitle.remove("title");

        ResponseStatusException error = assertThrows(
                ResponseStatusException.class,
                () -> controller.create(
                        auth,
                        "medical_history",
                        "0",
                        new Dto.RecordIn(null, null, missingTitle)));

        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        assertTrue(error.getReason().contains("title"));
        verifyNoInteractions(careIntegrity);
    }

    @Test
    void prePhaseEightTypesKeepTheirStaticPathWithoutCareIntegrityChecks() {
        controller.create(
                auth,
                "water",
                null,
                new Dto.RecordIn(null, LocalDate.of(2026, 1, 1), Map.of("ml", 250)));

        verifyNoInteractions(careIntegrity);
    }

    @ParameterizedTest
    @ValueSource(strings = {"medicine", "vault_item"})
    void deleteDelegatesSpecialCareRecordsToIntegrityService(String type) {
        Rec existing = record(type, new HashMap<>());
        when(records.findByIdAndUserId(existing.getId(), userId))
                .thenReturn(Optional.of(existing));

        controller.delete(auth, type, existing.getId());

        verify(records).findByIdAndUserId(existing.getId(), userId);
        verify(careIntegrity).deleteOwnedRecord(userId, existing);
        verify(records, never()).delete(any(Rec.class));
    }

    @Test
    void deleteKeepsTheOriginalRepositoryPathForOtherRecordTypes() {
        Rec existing = record("medical_history", validHistory("Delete me"));
        when(records.findByIdAndUserId(existing.getId(), userId))
                .thenReturn(Optional.of(existing));

        controller.delete(auth, "medical_history", existing.getId());

        verify(records).findByIdAndUserId(existing.getId(), userId);
        verify(records).delete(same(existing));
        verifyNoInteractions(careIntegrity);
    }

    @Test
    void deletePreservesOwnedLookupAndTypeMismatchNotFoundBehavior() {
        UUID missingId = UUID.randomUUID();
        Rec wrongType = record("medicine", new HashMap<>());
        when(records.findByIdAndUserId(missingId, userId)).thenReturn(Optional.empty());
        when(records.findByIdAndUserId(wrongType.getId(), userId))
                .thenReturn(Optional.of(wrongType));

        assertDeleteNotFound("medicine", missingId);
        assertDeleteNotFound("vault_item", wrongType.getId());

        verify(records).findByIdAndUserId(missingId, userId);
        verify(records).findByIdAndUserId(wrongType.getId(), userId);
        verify(records, never()).delete(any(Rec.class));
        verifyNoInteractions(careIntegrity);
    }

    private void assertDeleteNotFound(String type, UUID id) {
        ResponseStatusException error = assertThrows(
                ResponseStatusException.class,
                () -> controller.delete(auth, type, id));
        assertEquals(HttpStatus.NOT_FOUND, error.getStatusCode());
        assertEquals("Record not found", error.getReason());
    }

    private Rec record(String type, Map<String, Object> data) {
        Rec record = new Rec();
        record.setUserId(userId);
        record.setType(type);
        record.setData(data);
        return record;
    }

    private static Map<String, Object> validHistory(String title) {
        return new HashMap<>(Map.of(
                "kind", "condition",
                "title", title,
                "archived", false,
                "source", "user_entered"));
    }

    private static void assertHeaderError(Executable action) {
        ResponseStatusException error = assertThrows(ResponseStatusException.class, action::run);
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        assertTrue(error.getReason().contains(CareIntegrity.OFFSET_HEADER));
    }

    @FunctionalInterface
    private interface Executable {
        void run();
    }
}
