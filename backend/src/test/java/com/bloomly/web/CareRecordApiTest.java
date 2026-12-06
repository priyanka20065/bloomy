package com.bloomly.web;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
@Import(CareRecordApiTest.FixedClockConfig.class)
class CareRecordApiTest {

    private static final int MAX_DATA_BYTES = 256 * 1024;
    private static final Instant FIXED_INSTANT =
            Instant.parse("2026-03-15T23:30:00Z");
    private static final LocalDate FIXED_UTC_DAY =
            LocalDate.ofInstant(FIXED_INSTANT, ZoneOffset.UTC);
    private static final String PADDING_FIELD = "compatibilityPadding";
    private static final Set<String> RECORD_VIEW_FIELDS = Set.of(
            "id", "type", "clientId", "date", "data", "createdAt", "updatedAt");

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Autowired
    AttachmentRepository attachments;

    @Autowired
    RecRepository records;

    private Session session;

    @BeforeEach
    void registerUser() throws Exception {
        String email = "care-api-" + UUID.randomUUID() + "@example.com";
        MvcResult result = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "name", "Care API Test",
                                "email", email,
                                "password", "password123"))))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode response = read(result);
        session = new Session(
                response.get("token").asText(),
                UUID.fromString(response.at("/user/id").asText()));
    }

    @ParameterizedTest(name = "{0} accepts the same valid fixture on create, update, and sync")
    @ValueSource(strings = {"medicine", "medicine_log", "medical_history", "vault_item"})
    void validPhaseEightFixturesHaveCreateUpdateSyncParity(String type) throws Exception {
        CareFixture fixture = fixture(type);
        String requestBody = body(fixture.date(), fixture.validData());

        MvcResult created = postRecord(type, requestBody);
        assertEquals(200, created.getResponse().getStatus());
        JsonNode createdRecord = assertRecordView(read(created), fixture);

        UUID id = UUID.fromString(createdRecord.get("id").asText());
        MvcResult updated = putRecord(type, id, requestBody);
        assertEquals(200, updated.getResponse().getStatus());
        JsonNode updatedRecord = assertRecordView(read(updated), fixture);
        assertEquals(id.toString(), updatedRecord.get("id").asText());

        String syncClientId = "care-sync-valid-" + UUID.randomUUID();
        MvcResult synced = syncRecords(List.of(syncItem(
                type, syncClientId, fixture.date(), fixture.validData())));
        assertEquals(200, synced.getResponse().getStatus());
        JsonNode syncResponse = read(synced);
        assertEquals(Set.of("records"), fieldNames(syncResponse));
        assertEquals(1, syncResponse.get("records").size());
        assertRecordViewShape(
                syncResponse.get("records").get(0),
                type,
                syncClientId,
                fixture.date(),
                fixture.validData());
    }

    @ParameterizedTest(name = "{0} returns the same named static-validation error on create, update, and sync")
    @ValueSource(strings = {"medicine", "medicine_log", "medical_history", "vault_item"})
    void invalidPhaseEightFixturesHaveCreateUpdateSyncParity(String type) throws Exception {
        CareFixture fixture = fixture(type);
        UUID existingId = createValidRecord(fixture);
        String invalidBody = body(fixture.date(), fixture.invalidData());

        JsonNode createError = assertNamedError(
                postRecord(type, invalidBody), 400, fixture.invalidField());
        JsonNode updateError = assertNamedError(
                putRecord(type, existingId, invalidBody), 400, fixture.invalidField());
        JsonNode syncError = assertNamedError(
                syncRecords(List.of(syncItem(
                        type,
                        "care-sync-invalid-" + UUID.randomUUID(),
                        fixture.date(),
                        fixture.invalidData()))),
                400,
                fixture.invalidField());

        assertEquals(createError, updateError);
        assertEquals(createError, syncError);
    }

    @Test
    void unknownMedicineReferenceHasCreateUpdateSyncParity() throws Exception {
        UUID ownedMedicineId = createOwnedAsNeededMedicine();
        Map<String, Object> validLog = medicineLog(ownedMedicineId, null);
        MvcResult existing = postRecord(
                "medicine_log", body(FIXED_UTC_DAY, validLog));
        assertEquals(200, existing.getResponse().getStatus());
        UUID existingId = UUID.fromString(read(existing).get("id").asText());

        Map<String, Object> unknownLog = medicineLog(UUID.randomUUID(), null);
        String unknownBody = body(FIXED_UTC_DAY, unknownLog);
        JsonNode createError = assertNamedError(
                postRecord("medicine_log", unknownBody), 400, "medicineId");
        JsonNode updateError = assertNamedError(
                putRecord("medicine_log", existingId, unknownBody), 400, "medicineId");
        JsonNode syncError = assertNamedError(
                syncRecords(List.of(syncItem(
                        "medicine_log",
                        "care-sync-unknown-" + UUID.randomUUID(),
                        FIXED_UTC_DAY,
                        unknownLog))),
                400,
                "medicineId");

        assertEquals(
                "medicineId does not identify an owned medicine",
                createError.get("error").asText());
        assertEquals(createError, updateError);
        assertEquals(createError, syncError);
    }

    @Test
    void syncReturnsKnownMedicineLogAndLegacyItemInArrayOrderIdempotently()
            throws Exception {
        String medicineClientId = "care-known-medicine-" + UUID.randomUUID();
        Map<String, Object> medicine = scheduledMedicine();
        MvcResult created = postRecord(
                "medicine", body(medicineClientId, null, medicine));
        assertEquals(200, created.getResponse().getStatus());
        JsonNode createdMedicine = read(created);
        UUID medicineId = UUID.fromString(createdMedicine.get("id").asText());

        String logClientId = "medicine-log:" + medicineId + ":"
                + FIXED_UTC_DAY + ":08:00";
        Map<String, Object> log = medicineLog(medicineId, "08:00");
        String legacyClientId = "legacy-water-" + UUID.randomUUID();
        Map<String, Object> legacyWater = mutable("ml", 275);

        // Sync cannot substitute an id generated by an earlier item. The meaningful
        // same-request case is an idempotent existing medicine whose persisted id is
        // already known, followed by a log that carries that id.
        List<Map<String, Object>> items = List.of(
                syncItem("medicine", medicineClientId, null, medicine),
                syncItem("medicine_log", logClientId, FIXED_UTC_DAY, log),
                syncItem("water", legacyClientId, FIXED_UTC_DAY, legacyWater));

        JsonNode first = assertSuccessfulSync(syncRecords(items), 3);
        assertRecordViewShape(
                first.get(0), "medicine", medicineClientId, null, medicine);
        assertEquals(medicineId.toString(), first.get(0).get("id").asText());
        assertRecordViewShape(
                first.get(1),
                "medicine_log",
                logClientId,
                FIXED_UTC_DAY,
                log);
        assertRecordViewShape(
                first.get(2),
                "water",
                legacyClientId,
                FIXED_UTC_DAY,
                legacyWater);

        JsonNode retried = assertSuccessfulSync(syncRecords(items), 3);
        for (int index = 0; index < items.size(); index++) {
            assertEquals(
                    first.get(index).get("id"),
                    retried.get(index).get("id"));
        }
        assertEquals(1, records.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(
                session.userId(), "medicine").size());
        assertEquals(1, records.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(
                session.userId(), "medicine_log").size());
        assertEquals(1, records.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(
                session.userId(), "water").size());
    }

    @Test
    void syncStopsInArrayOrderAndKeepsOnlyItemsCommittedBeforeUnknownReference()
            throws Exception {
        UUID unavailableFutureResponseId = UUID.randomUUID();
        Map<String, Object> unknownLog = medicineLog(
                unavailableFutureResponseId, null);
        String committedMedicineClientId =
                "care-before-failure-" + UUID.randomUUID();
        String rejectedLogClientId = "care-unknown-log-" + UUID.randomUUID();
        String unprocessedMedicineClientId =
                "care-after-failure-" + UUID.randomUUID();

        MvcResult medicineThenUnknownLog = syncRecords(List.of(
                syncItem(
                        "medicine",
                        committedMedicineClientId,
                        null,
                        validMedicine()),
                syncItem(
                        "medicine_log",
                        rejectedLogClientId,
                        FIXED_UTC_DAY,
                        unknownLog),
                syncItem(
                        "medicine",
                        unprocessedMedicineClientId,
                        null,
                        validMedicine())));
        JsonNode firstError = assertNamedError(
                medicineThenUnknownLog, 400, "medicineId");
        assertEquals(
                "medicineId does not identify an owned medicine",
                firstError.get("error").asText());

        Rec committedMedicine = records.findByUserIdAndClientId(
                        session.userId(), committedMedicineClientId)
                .orElseThrow();
        assertNotEquals(unavailableFutureResponseId, committedMedicine.getId());
        assertTrue(records.findByUserIdAndClientId(
                session.userId(), rejectedLogClientId).isEmpty());
        assertTrue(records.findByUserIdAndClientId(
                session.userId(), unprocessedMedicineClientId).isEmpty());

        String logFirstClientId = "care-log-first-" + UUID.randomUUID();
        String neverCreatedMedicineClientId =
                "care-never-created-" + UUID.randomUUID();
        JsonNode reverseError = assertNamedError(
                syncRecords(List.of(
                        syncItem(
                                "medicine_log",
                                logFirstClientId,
                                FIXED_UTC_DAY,
                                medicineLog(UUID.randomUUID(), null)),
                        syncItem(
                                "medicine",
                                neverCreatedMedicineClientId,
                                null,
                                validMedicine()))),
                400,
                "medicineId");
        assertEquals(firstError, reverseError);
        assertTrue(records.findByUserIdAndClientId(
                session.userId(), logFirstClientId).isEmpty());
        assertTrue(records.findByUserIdAndClientId(
                session.userId(), neverCreatedMedicineClientId).isEmpty());
    }

    @Test
    void syncUsesCareOffsetHeaderAndNamesInvalidOffset() throws Exception {
        LocalDate eastOfUtcDay = LocalDate.ofInstant(
                FIXED_INSTANT, ZoneOffset.ofHours(14));
        assertEquals(FIXED_UTC_DAY.plusDays(1), eastOfUtcDay);
        Map<String, Object> history = mutable(
                "kind", "condition",
                "title", "Offset boundary history",
                "archived", false,
                "source", "user_entered");

        String acceptedClientId = "care-offset-accepted-" + UUID.randomUUID();
        JsonNode accepted = assertSuccessfulSync(
                syncRecords(
                        List.of(syncItem(
                                "medical_history",
                                acceptedClientId,
                                eastOfUtcDay,
                                history)),
                        "840"),
                1);
        assertRecordViewShape(
                accepted.get(0),
                "medical_history",
                acceptedClientId,
                eastOfUtcDay,
                history);

        JsonNode utcError = assertNamedError(
                syncRecords(List.of(syncItem(
                        "medical_history",
                        "care-offset-utc-" + UUID.randomUUID(),
                        eastOfUtcDay,
                        history))),
                400,
                "date");
        assertEquals(
                "medical_history date must not be after the current local day",
                utcError.get("error").asText());

        JsonNode headerError = assertNamedError(
                syncRecords(
                        List.of(syncItem(
                                "medical_history",
                                "care-offset-invalid-" + UUID.randomUUID(),
                                FIXED_UTC_DAY,
                                history)),
                        "841"),
                400,
                CareIntegrity.OFFSET_HEADER);
        assertEquals(
                CareIntegrity.OFFSET_HEADER
                        + " must be a whole number from -840 through 840",
                headerError.get("error").asText());
    }

    @ParameterizedTest(name = "{0} enforces the 256 KiB data boundary on create and update")
    @ValueSource(strings = {"medicine", "medicine_log", "medical_history", "vault_item"})
    void dataSizeBoundaryHasCreateUpdateParity(String type) throws Exception {
        CareFixture fixture = fixture(type);
        Map<String, Object> atLimit = paddedTo(fixture.validData(), MAX_DATA_BYTES);
        assertEquals(MAX_DATA_BYTES, json.writeValueAsBytes(atLimit).length);
        String atLimitBody = body(fixture.date(), atLimit);

        MvcResult created = postRecord(type, atLimitBody);
        assertEquals(200, created.getResponse().getStatus());
        UUID id = UUID.fromString(read(created).get("id").asText());
        assertEquals(200, putRecord(type, id, atLimitBody).getResponse().getStatus());

        Map<String, Object> overLimit = new LinkedHashMap<>(atLimit);
        overLimit.put(PADDING_FIELD, atLimit.get(PADDING_FIELD) + "x");
        assertEquals(MAX_DATA_BYTES + 1, json.writeValueAsBytes(overLimit).length);
        String overLimitBody = body(fixture.date(), overLimit);

        JsonNode createError = assertNamedError(postRecord(type, overLimitBody), 413, "data");
        JsonNode updateError = assertNamedError(putRecord(type, id, overLimitBody), 413, "data");
        assertEquals(createError, updateError);
    }

    @Test
    void malformedDateNamesDateOnCreateAndUpdate() throws Exception {
        CareFixture fixture = fixture("medicine");
        UUID existingId = createValidRecord(fixture);
        String malformedDateBody = "{\"date\":\"31/12/2025\",\"data\":"
                + json.writeValueAsString(fixture.validData()) + "}";

        JsonNode createError = assertNamedError(
                postRecord(fixture.type(), malformedDateBody), 400, "date");
        JsonNode updateError = assertNamedError(
                putRecord(fixture.type(), existingId, malformedDateBody), 400, "date");

        assertEquals("date must be an ISO date (YYYY-MM-DD)", createError.get("error").asText());
        assertEquals(createError, updateError);
    }

    @Test
    void wrongDataTypeNamesDataOnCreateAndUpdate() throws Exception {
        CareFixture fixture = fixture("medicine");
        UUID existingId = createValidRecord(fixture);
        String wrongDataTypeBody = "{\"date\":null,\"data\":\"not-an-object\"}";

        JsonNode createError = assertNamedError(
                postRecord(fixture.type(), wrongDataTypeBody), 400, "data");
        JsonNode updateError = assertNamedError(
                putRecord(fixture.type(), existingId, wrongDataTypeBody), 400, "data");

        assertEquals("data has an invalid type or format", createError.get("error").asText());
        assertEquals(createError, updateError);
    }

    @Test
    void unrelatedRecordTypeRetainsExistingStatusesAndResponseShapes() throws Exception {
        LocalDate date = LocalDate.of(2025, 5, 1);
        Map<String, Object> validWater = mutable("ml", 250);
        String validBody = body(date, validWater);

        MvcResult created = postRecord("water", validBody);
        assertEquals(200, created.getResponse().getStatus());
        JsonNode createdRecord = read(created);
        assertRecordViewShape(createdRecord, "water", date, validWater);
        UUID id = UUID.fromString(createdRecord.get("id").asText());

        MvcResult updated = putRecord("water", id, validBody);
        assertEquals(200, updated.getResponse().getStatus());
        assertRecordViewShape(read(updated), "water", date, validWater);

        String invalidBody = body(date, mutable("ml", 0));
        JsonNode createError = assertNamedError(postRecord("water", invalidBody), 400, "ml");
        JsonNode updateError = assertNamedError(putRecord("water", id, invalidBody), 400, "ml");
        assertEquals(createError, updateError);
    }

    private CareFixture fixture(String type) throws Exception {
        return switch (type) {
            case "medicine" -> {
                Map<String, Object> valid = validMedicine();
                Map<String, Object> invalid = new LinkedHashMap<>(valid);
                invalid.put("scheduleMode", "daily");
                yield new CareFixture(type, null, valid, invalid, "scheduleMode");
            }
            case "medicine_log" -> {
                UUID medicineId = createOwnedAsNeededMedicine();
                Map<String, Object> valid = medicineLog(medicineId, null);
                Map<String, Object> invalid = new LinkedHashMap<>(valid);
                invalid.put("status", "done");
                yield new CareFixture(
                        type,
                        FIXED_UTC_DAY,
                        valid,
                        invalid,
                        "status");
            }
            case "medical_history" -> {
                Map<String, Object> valid = mutable(
                        "kind", "condition",
                        "title", "Seasonal history",
                        "archived", false,
                        "source", "user_entered");
                Map<String, Object> invalid = new LinkedHashMap<>(valid);
                invalid.put("source", "clinician_confirmed");
                yield new CareFixture(type, null, valid, invalid, "source");
            }
            case "vault_item" -> {
                UUID fileId = saveOwnedVaultFile();
                Map<String, Object> valid = mutable(
                        "title", "Insurance document",
                        "category", "insurance",
                        "favorite", false,
                        "archived", false,
                        "fileIds", List.of(fileId.toString()));
                Map<String, Object> invalid = new LinkedHashMap<>(valid);
                invalid.put("favorite", "yes");
                yield new CareFixture(type, null, valid, invalid, "favorite");
            }
            default -> throw new IllegalArgumentException("Unknown care type " + type);
        };
    }

    private UUID createOwnedAsNeededMedicine() throws Exception {
        String requestBody = body(null, validMedicine());
        MvcResult result = postRecord("medicine", requestBody);
        assertEquals(200, result.getResponse().getStatus());
        return UUID.fromString(read(result).get("id").asText());
    }

    private UUID saveOwnedVaultFile() {
        Attachment attachment = new Attachment();
        attachment.setUserId(session.userId());
        attachment.setPurpose("vault");
        attachment.setContentType("application/pdf");
        attachment.setOriginalName("owned-document.pdf");
        attachment.setSizeBytes(3);
        attachment.setSha256("a".repeat(64));
        attachment.setIv(new byte[12]);
        attachment.setData(new byte[]{1, 2, 3});
        return attachments.saveAndFlush(attachment).getId();
    }

    private UUID createValidRecord(CareFixture fixture) throws Exception {
        MvcResult result = postRecord(fixture.type(), body(fixture.date(), fixture.validData()));
        assertEquals(200, result.getResponse().getStatus());
        return UUID.fromString(read(result).get("id").asText());
    }

    private MvcResult postRecord(String type, String requestBody) throws Exception {
        return mvc.perform(auth(post("/api/records/" + type))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(requestBody))
                .andReturn();
    }

    private MvcResult putRecord(String type, UUID id, String requestBody) throws Exception {
        return mvc.perform(auth(put("/api/records/" + type + "/" + id))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(requestBody))
                .andReturn();
    }

    private MvcResult syncRecords(List<Map<String, Object>> items) throws Exception {
        return syncRecords(items, null);
    }

    private MvcResult syncRecords(
            List<Map<String, Object>> items,
            String utcOffsetMinutes) throws Exception {
        MockHttpServletRequestBuilder request = auth(post("/api/records/sync"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("items", items)));
        if (utcOffsetMinutes != null) {
            request.header(CareIntegrity.OFFSET_HEADER, utcOffsetMinutes);
        }
        return mvc.perform(request).andReturn();
    }

    private MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder request) {
        return request.header("Authorization", "Bearer " + session.token());
    }

    private String body(LocalDate date, Map<String, Object> data) throws Exception {
        return body(null, date, data);
    }

    private String body(
            String clientId,
            LocalDate date,
            Map<String, Object> data) throws Exception {
        Map<String, Object> envelope = new LinkedHashMap<>();
        if (clientId != null) {
            envelope.put("clientId", clientId);
        }
        envelope.put("date", date == null ? null : date.toString());
        envelope.put("data", data);
        return json.writeValueAsString(envelope);
    }

    private static Map<String, Object> syncItem(
            String type,
            String clientId,
            LocalDate date,
            Map<String, Object> data) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("type", type);
        item.put("clientId", clientId);
        item.put("date", date == null ? null : date.toString());
        item.put("data", data);
        return item;
    }

    private Map<String, Object> paddedTo(Map<String, Object> base, int targetBytes) throws Exception {
        Map<String, Object> padded = new LinkedHashMap<>(base);
        padded.put(PADDING_FIELD, "");
        int unpaddedBytes = json.writeValueAsBytes(padded).length;
        assertTrue(unpaddedBytes <= targetBytes);
        padded.put(PADDING_FIELD, "x".repeat(targetBytes - unpaddedBytes));
        return padded;
    }

    private JsonNode assertRecordView(JsonNode response, CareFixture fixture) {
        assertRecordViewShape(response, fixture.type(), fixture.date(), fixture.validData());
        return response;
    }

    private JsonNode assertSuccessfulSync(MvcResult result, int expectedSize)
            throws Exception {
        assertEquals(
                200,
                result.getResponse().getStatus(),
                result.getResponse().getContentAsString());
        JsonNode response = read(result);
        assertEquals(Set.of("records"), fieldNames(response));
        assertEquals(expectedSize, response.get("records").size());
        return response.get("records");
    }

    private void assertRecordViewShape(
            JsonNode response,
            String type,
            LocalDate date,
            Map<String, Object> expectedData) {
        assertRecordViewShape(response, type, null, date, expectedData);
    }

    private void assertRecordViewShape(
            JsonNode response,
            String type,
            String clientId,
            LocalDate date,
            Map<String, Object> expectedData) {
        assertTrue(response.isObject());
        assertEquals(RECORD_VIEW_FIELDS, fieldNames(response));
        assertNotNull(UUID.fromString(response.get("id").asText()));
        assertEquals(type, response.get("type").asText());
        if (clientId == null) {
            assertTrue(response.get("clientId").isNull());
        } else {
            assertEquals(clientId, response.get("clientId").asText());
        }
        if (date == null) {
            assertTrue(response.get("date").isNull());
        } else {
            assertEquals(date.toString(), response.get("date").asText());
        }
        assertEquals(json.valueToTree(expectedData), response.get("data"));
        assertNotNull(Instant.parse(response.get("createdAt").asText()));
        assertNotNull(Instant.parse(response.get("updatedAt").asText()));
    }

    private JsonNode assertNamedError(MvcResult result, int status, String field) throws Exception {
        assertEquals(status, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        JsonNode response = read(result);
        assertTrue(response.isObject());
        assertEquals(Set.of("error"), fieldNames(response));
        assertTrue(response.get("error").asText().contains(field), response.toString());
        return response;
    }

    private JsonNode read(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }

    private static Set<String> fieldNames(JsonNode object) {
        Set<String> names = new HashSet<>();
        object.fieldNames().forEachRemaining(names::add);
        return names;
    }

    private static Map<String, Object> validMedicine() {
        return mutable(
                "name", "Daily support",
                "kind", "supplement",
                "scheduleMode", "as_needed",
                "status", "active");
    }

    private static Map<String, Object> scheduledMedicine() {
        return mutable(
                "name", "Morning medicine",
                "kind", "medicine",
                "scheduleMode", "scheduled",
                "times", List.of("08:00"),
                "status", "active");
    }

    private static Map<String, Object> medicineLog(
            UUID medicineId,
            String scheduledTime) {
        Map<String, Object> log = mutable(
                "medicineId", medicineId.toString(),
                "status", "taken",
                "loggedAt", FIXED_INSTANT.minusSeconds(30).toString());
        if (scheduledTime != null) {
            log.put("scheduledTime", scheduledTime);
        }
        return log;
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }

    private record Session(String token, UUID userId) {}

    private record CareFixture(
            String type,
            LocalDate date,
            Map<String, Object> validData,
            Map<String, Object> invalidData,
            String invalidField) {}

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClockConfig {

        @Bean
        @Primary
        Clock careRecordApiClock() {
            return Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);
        }
    }
}
