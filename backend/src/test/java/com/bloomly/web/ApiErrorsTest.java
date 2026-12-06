package com.bloomly.web;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.mock.http.MockHttpInputMessage;

import java.nio.charset.StandardCharsets;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class ApiErrorsTest {

    private final ApiErrors errors = new ApiErrors();
    private final ObjectMapper mapper = JsonMapper.builder().findAndAddModules().build();

    @Test
    void invalidRecordDateNamesDateWithoutExposingJacksonDetails() {
        HttpMessageNotReadableException exception = unreadable(
                "{\"date\":\"31/12/2025\",\"data\":{}}",
                Dto.RecordIn.class);

        assertBadRequest(
                errors.unreadable(exception),
                "date must be an ISO date (YYYY-MM-DD)");
    }

    @Test
    void invalidNestedSyncDateUsesTheEnvelopeFieldName() {
        HttpMessageNotReadableException exception = unreadable(
                "{\"items\":[{\"type\":\"medicine\",\"date\":\"not-a-date\",\"data\":{}}]}",
                Dto.SyncRequest.class);

        assertBadRequest(
                errors.unreadable(exception),
                "date must be an ISO date (YYYY-MM-DD)");
    }

    @Test
    void nonObjectRecordDataNamesDataWithoutExposingJacksonDetails() {
        HttpMessageNotReadableException exception = unreadable(
                "{\"date\":\"2025-12-31\",\"data\":\"not-an-object\"}",
                Dto.RecordIn.class);

        assertBadRequest(
                errors.unreadable(exception),
                "data has an invalid type or format");
    }

    @Test
    void malformedJsonWithoutAMappingPathKeepsTheGenericResponse() {
        HttpMessageNotReadableException exception = unreadable("{", Dto.RecordIn.class);

        assertBadRequest(
                errors.unreadable(exception),
                "Malformed or invalid request body");
    }

    private HttpMessageNotReadableException unreadable(String body, Class<?> targetType) {
        JsonProcessingException cause = assertThrows(
                JsonProcessingException.class,
                () -> mapper.readValue(body, targetType));
        return new HttpMessageNotReadableException(
                "Unreadable request body",
                cause,
                new MockHttpInputMessage(body.getBytes(StandardCharsets.UTF_8)));
    }

    private static void assertBadRequest(
            ResponseEntity<Map<String, Object>> response,
            String expectedMessage) {
        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertEquals(Map.of("error", expectedMessage), response.getBody());
    }
}
