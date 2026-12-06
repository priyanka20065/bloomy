package com.bloomly.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Feature: phase-8-medical-care, Property 16: Backend local-day and instant
 * boundaries follow the injected Clock.
 *
 * **Validates: Requirements 4.9, 4.10, 7.5, 7.6, 12.4**
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
@Import(CareClockBoundaryPropertyTest.FixedClockConfig.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CareClockBoundaryPropertyTest {

    private static final Instant FIXED_INSTANT =
            Instant.parse("2025-12-31T12:00:00Z");

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    private String token;
    private UUID medicineId;

    @BeforeAll
    void createOwnedAsNeededMedicine() throws Exception {
        String email = "clock-" + UUID.randomUUID() + "@example.com";
        JsonNode registration = read(mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "name", "Clock Boundary Test",
                                "email", email,
                                "password", "password123"))))
                .andExpect(status().isCreated())
                .andReturn()
                .getResponse()
                .getContentAsString());
        token = registration.get("token").asText();

        String medicineResponse = postRecord(
                        "medicine",
                        null,
                        Map.of(
                                "name", "Boundary medicine",
                                "kind", "medicine",
                                "scheduleMode", "as_needed",
                                "status", "active"),
                        null)
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        medicineId = UUID.fromString(read(medicineResponse).get("id").asText());
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("localDayCases")
    void localDayAndYearBoundariesFollowTheRequestOffset(
            String description,
            String offsetHeader,
            LocalDate localDay) throws Exception {
        postRecord("medicine_log", localDay, validLog(FIXED_INSTANT), offsetHeader)
                .andExpect(status().isOk());
        postRecord("medicine_log", localDay.plusDays(1), validLog(FIXED_INSTANT), offsetHeader)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("date")));

        postRecord("medical_history", localDay, validHistory(), offsetHeader)
                .andExpect(status().isOk());
        postRecord("medical_history", localDay.plusDays(1), validHistory(), offsetHeader)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("date")));

        postRecord(
                        "medical_history",
                        null,
                        validHistoryWithYear(localDay.getYear()),
                        offsetHeader)
                .andExpect(status().isOk());
        postRecord(
                        "medical_history",
                        null,
                        validHistoryWithYear(localDay.getYear() + 1),
                        offsetHeader)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("year")));
    }

    static Stream<Arguments> localDayCases() {
        return Stream.of(
                Arguments.of(
                        "absent header falls back to UTC",
                        null,
                        LocalDate.of(2025, 12, 31)),
                Arguments.of(
                        "negative extreme offset",
                        "-840",
                        LocalDate.of(2025, 12, 30)),
                Arguments.of(
                        "negative offset",
                        "-60",
                        LocalDate.of(2025, 12, 31)),
                Arguments.of(
                        "positive offset",
                        "60",
                        LocalDate.of(2025, 12, 31)),
                Arguments.of(
                        "positive extreme offset crosses the year",
                        "840",
                        LocalDate.of(2026, 1, 1)));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("loggedAtCases")
    void loggedAtBoundaryFollowsTheInjectedClock(
            String description,
            Instant loggedAt,
            boolean accepted) throws Exception {
        ResultActions result = postRecord(
                "medicine_log",
                LocalDate.of(2025, 12, 31),
                validLog(loggedAt),
                null);

        if (accepted) {
            result.andExpect(status().isOk());
        } else {
            result.andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error", containsString("loggedAt")));
        }
    }

    static Stream<Arguments> loggedAtCases() {
        Instant boundary = FIXED_INSTANT.plusSeconds(5 * 60L);
        return Stream.of(
                Arguments.of("exactly Clock plus five minutes is accepted", boundary, true),
                Arguments.of(
                        "one instant beyond Clock plus five minutes is rejected",
                        boundary.plusNanos(1),
                        false));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidOffsetHeaders")
    void malformedAndOutOfRangeHeadersNameTheHeader(
            String description,
            String invalidHeader) throws Exception {
        postRecord("medical_history", null, validHistory(), invalidHeader)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath(
                        "$.error",
                        containsString(CareIntegrity.OFFSET_HEADER)));
    }

    static Stream<Arguments> invalidOffsetHeaders() {
        return Stream.of(
                Arguments.of("non-numeric header", "not-a-number"),
                Arguments.of("fractional header", "60.5"),
                Arguments.of("below minimum header", "-841"),
                Arguments.of("above maximum header", "841"));
    }

    private ResultActions postRecord(
            String type,
            LocalDate date,
            Map<String, Object> data,
            String offsetHeader) throws Exception {
        Map<String, Object> input = new HashMap<>();
        if (date != null) {
            input.put("date", date.toString());
        }
        input.put("data", data);

        MockHttpServletRequestBuilder request = post("/api/records/" + type)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(input));
        if (offsetHeader != null) {
            request.header(CareIntegrity.OFFSET_HEADER, offsetHeader);
        }
        return mvc.perform(request);
    }

    private Map<String, Object> validLog(Instant loggedAt) {
        return Map.of(
                "medicineId", medicineId.toString(),
                "status", "taken",
                "loggedAt", loggedAt.toString());
    }

    private static Map<String, Object> validHistory() {
        return Map.of(
                "kind", "condition",
                "title", "Boundary history",
                "archived", false,
                "source", "user_entered");
    }

    private static Map<String, Object> validHistoryWithYear(int year) {
        Map<String, Object> history = new HashMap<>(validHistory());
        history.put("year", year);
        return history;
    }

    private JsonNode read(String content) throws Exception {
        return json.readTree(content);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClockConfig {

        @Bean
        @Primary
        Clock propertyTestClock() {
            return Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);
        }
    }
}
