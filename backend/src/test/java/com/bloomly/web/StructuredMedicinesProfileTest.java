package com.bloomly.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Endpoint coverage for monotonic structured medicine mode.
 * Validates Requirements 6.1, 6.15-6.18, 8.16, 14.7, and 18.17.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class StructuredMedicinesProfileTest {

    private static final List<String> MEDICINES = List.of("Iron", "Vitamin D");
    private static final List<String> CONDITIONS = List.of("PCOS", "Asthma");
    private static final List<String> ALLERGIES = List.of("Pollen", "Latex");

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    enum Endpoint {
        PUT,
        PATCH
    }

    record Session(String token) {}

    @ParameterizedTest(name = "{0} accepts absent to true")
    @EnumSource(Endpoint.class)
    void absentCanBecomeTrueWithoutChangingLegacyArrays(Endpoint endpoint) throws Exception {
        Session session = register();
        JsonNode initial = seedLegacyProfile(session, null);
        assertFalse(initial.has("structuredMedicines"));

        JsonNode saved = profile(writeProfile(endpoint, session, structuredUpdate(endpoint, true), 200));

        assertTrue(saved.get("structuredMedicines").asBoolean());
        assertLegacyArrays(saved);
    }

    @ParameterizedTest(name = "{0} accepts false to true")
    @EnumSource(Endpoint.class)
    void falseCanBecomeTrueWithoutChangingLegacyArrays(Endpoint endpoint) throws Exception {
        Session session = register();
        JsonNode initial = seedLegacyProfile(session, false);
        assertFalse(initial.get("structuredMedicines").asBoolean());

        JsonNode saved = profile(writeProfile(endpoint, session, structuredUpdate(endpoint, true), 200));

        assertTrue(saved.get("structuredMedicines").asBoolean());
        assertLegacyArrays(saved);
    }

    @ParameterizedTest(name = "{0} retains true during unrelated updates")
    @EnumSource(Endpoint.class)
    void trueSurvivesUnrelatedUpdatesWithoutChangingLegacyArrays(Endpoint endpoint) throws Exception {
        Session session = register();
        seedLegacyProfile(session, true);

        MvcResult result;
        if (endpoint == Endpoint.PUT) {
            result = mvc.perform(authorize(put("/api/me"), session)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body(Map.of("name", "Renamed User"))))
                    .andExpect(status().isOk())
                    .andReturn();
            assertEquals("Renamed User", read(result).get("name").asText());
        } else {
            result = mvc.perform(authorize(patch("/api/me/profile"), session)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body(Map.of("bunnyName", "Clover"))))
                    .andExpect(status().isOk())
                    .andReturn();
            assertEquals("Clover", profile(result).get("bunnyName").asText());
        }

        JsonNode saved = profile(result);
        assertTrue(saved.get("structuredMedicines").asBoolean());
        assertLegacyArrays(saved);
    }

    @ParameterizedTest(name = "{0} rejects true to false")
    @EnumSource(Endpoint.class)
    void trueCannotBecomeFalse(Endpoint endpoint) throws Exception {
        Session session = register();
        seedLegacyProfile(session, true);

        assertStructuredMedicinesError(writeProfile(endpoint, session, structuredUpdate(endpoint, false), 400));
        assertStoredStructuredProfileUnchanged(session);
    }

    @ParameterizedTest(name = "{0} rejects true removal")
    @EnumSource(Endpoint.class)
    void trueCannotBeRemoved(Endpoint endpoint) throws Exception {
        Session session = register();
        seedLegacyProfile(session, true);

        Map<String, Object> update = legacyProfile();
        if (endpoint == Endpoint.PATCH) {
            update = new LinkedHashMap<>();
            update.put("structuredMedicines", null);
        }

        assertStructuredMedicinesError(writeProfile(endpoint, session, update, 400));
        assertStoredStructuredProfileUnchanged(session);
    }

    @ParameterizedTest(name = "{0} rejects a wrong structuredMedicines type")
    @EnumSource(Endpoint.class)
    void wrongTypeIsRejected(Endpoint endpoint) throws Exception {
        Session session = register();
        seedLegacyProfile(session, true);
        Map<String, Object> update = endpoint == Endpoint.PUT ? legacyProfile() : new LinkedHashMap<>();
        update.put("structuredMedicines", "true");

        assertStructuredMedicinesError(writeProfile(endpoint, session, update, 400));
        assertStoredStructuredProfileUnchanged(session);
    }

    private Session register() throws Exception {
        String email = "structured-" + UUID.randomUUID() + "@example.com";
        MvcResult result = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of(
                                "name", "Profile Test",
                                "email", email,
                                "password", "password123"))))
                .andExpect(status().isCreated())
                .andReturn();
        return new Session(read(result).get("token").asText());
    }

    private JsonNode seedLegacyProfile(Session session, Boolean structuredMedicines) throws Exception {
        Map<String, Object> profile = legacyProfile();
        if (structuredMedicines != null) {
            profile.put("structuredMedicines", structuredMedicines);
        }
        return profile(writeProfile(Endpoint.PATCH, session, profile, 200));
    }

    private MvcResult writeProfile(
            Endpoint endpoint,
            Session session,
            Map<String, Object> profile,
            int expectedStatus
    ) throws Exception {
        Object requestBody = endpoint == Endpoint.PUT ? Map.of("profile", profile) : profile;
        MockHttpServletRequestBuilder request = endpoint == Endpoint.PUT
                ? put("/api/me")
                : patch("/api/me/profile");
        return mvc.perform(authorize(request, session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(requestBody)))
                .andExpect(status().is(expectedStatus))
                .andReturn();
    }

    private void assertStoredStructuredProfileUnchanged(Session session) throws Exception {
        MvcResult result = mvc.perform(authorize(get("/api/me"), session))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode stored = profile(result);
        assertTrue(stored.get("structuredMedicines").asBoolean());
        assertLegacyArrays(stored);
    }

    private void assertStructuredMedicinesError(MvcResult result) throws Exception {
        JsonNode response = read(result);
        assertTrue(response.get("error").asText().contains("structuredMedicines"),
                result.getResponse().getContentAsString());
    }

    private void assertLegacyArrays(JsonNode profile) {
        assertEquals(json.valueToTree(MEDICINES), profile.get("medicines"));
        assertEquals(json.valueToTree(CONDITIONS), profile.get("conditions"));
        assertEquals(json.valueToTree(ALLERGIES), profile.get("allergies"));
    }

    private Map<String, Object> legacyProfile() {
        Map<String, Object> profile = new LinkedHashMap<>();
        profile.put("medicines", MEDICINES);
        profile.put("conditions", CONDITIONS);
        profile.put("allergies", ALLERGIES);
        return profile;
    }

    private Map<String, Object> structuredUpdate(Endpoint endpoint, boolean value) {
        Map<String, Object> profile = endpoint == Endpoint.PUT ? legacyProfile() : new LinkedHashMap<>();
        profile.put("structuredMedicines", value);
        return profile;
    }

    private MockHttpServletRequestBuilder authorize(MockHttpServletRequestBuilder request, Session session) {
        return request.header("Authorization", "Bearer " + session.token());
    }

    private String body(Object value) throws Exception {
        return json.writeValueAsString(value);
    }

    private JsonNode read(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }

    private JsonNode profile(MvcResult result) throws Exception {
        return read(result).get("profile");
    }
}
