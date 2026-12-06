package com.bloomly.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ProfileRulesTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void structuredMedicinesIsOptionalAndBooleanWhenPresent() {
        assertDoesNotThrow(() -> ProfileRules.check(Map.of(), mapper));
        assertDoesNotThrow(() -> ProfileRules.check(Map.of("structuredMedicines", false), mapper));
        assertDoesNotThrow(() -> ProfileRules.check(Map.of("structuredMedicines", true), mapper));
    }

    @Test
    void structuredMedicinesRejectsWrongTypesIncludingNull() {
        for (Object value : List.of("true", 1, List.of(true), Map.of("value", true))) {
            ResponseStatusException error = assertBad(() ->
                    ProfileRules.check(Map.of("structuredMedicines", value), mapper));
            assertTrue(error.getReason().contains("structuredMedicines"));
        }

        Map<String, Object> withNull = new LinkedHashMap<>();
        withNull.put("structuredMedicines", null);
        ResponseStatusException error = assertBad(() -> ProfileRules.check(withNull, mapper));
        assertTrue(error.getReason().contains("structuredMedicines"));
    }

    @Test
    void transitionAllowsInactiveProfilesToBecomeStructuredAndTrueToRemainTrue() {
        assertDoesNotThrow(() -> ProfileRules.checkTransition(Map.of(), Map.of("structuredMedicines", true)));
        assertDoesNotThrow(() -> ProfileRules.checkTransition(
                Map.of("structuredMedicines", false), Map.of("structuredMedicines", true)));
        assertDoesNotThrow(() -> ProfileRules.checkTransition(
                Map.of("structuredMedicines", false), Map.of()));
        assertDoesNotThrow(() -> ProfileRules.checkTransition(
                Map.of("structuredMedicines", true),
                Map.of("structuredMedicines", true, "bunnyName", "Bloom")));
    }

    @Test
    void transitionRejectsClearingOrRemovingStoredTrue() {
        ResponseStatusException cleared = assertBad(() -> ProfileRules.checkTransition(
                Map.of("structuredMedicines", true), Map.of("structuredMedicines", false)));
        assertTrue(cleared.getReason().contains("structuredMedicines"));

        ResponseStatusException removed = assertBad(() -> ProfileRules.checkTransition(
                Map.of("structuredMedicines", true), Map.of("bunnyName", "Bloom")));
        assertTrue(removed.getReason().contains("structuredMedicines"));
    }

    @Test
    void enablingStructuredModeDoesNotChangeLegacyArraysOrUnknownProfileData() {
        Map<String, Object> oldProfile = new LinkedHashMap<>();
        oldProfile.put("medicines", List.of("Iron", "Vitamin D"));
        oldProfile.put("conditions", List.of("PCOS"));
        oldProfile.put("allergies", List.of("Pollen"));
        oldProfile.put("futureProfileKey", Map.of("enabled", true));

        Map<String, Object> mergedProfile = new LinkedHashMap<>(oldProfile);
        mergedProfile.put("structuredMedicines", true);

        assertDoesNotThrow(() -> ProfileRules.check(mergedProfile, mapper));
        assertDoesNotThrow(() -> ProfileRules.checkTransition(oldProfile, mergedProfile));
        assertEquals(List.of("Iron", "Vitamin D"), mergedProfile.get("medicines"));
        assertEquals(List.of("PCOS"), mergedProfile.get("conditions"));
        assertEquals(List.of("Pollen"), mergedProfile.get("allergies"));
        assertEquals(Map.of("enabled", true), mergedProfile.get("futureProfileKey"));
    }

    private static ResponseStatusException assertBad(Executable action) {
        ResponseStatusException error = assertThrows(ResponseStatusException.class, action);
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        return error;
    }
}
