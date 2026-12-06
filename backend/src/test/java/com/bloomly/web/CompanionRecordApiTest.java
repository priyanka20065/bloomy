package com.bloomly.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Record API dispatch of the Phase 9 types to {@link CompanionRules}; pre-Phase-9 types keep their validators.
 * Create (POST), update (PUT) and offline sync must apply identical validation, the same 256 KiB data limit and
 * the same user-scoped clientId idempotency.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class CompanionRecordApiTest {
    private static final int MAX_DATA_BYTES = 256 * 1024;
    private static final String PADDING_FIELD = "compatibilityPadding";
    private static final String MID = "6f1c2b9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f";
    private static final String MONDAY = "2026-03-09";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    String token;

    @BeforeEach
    void register() throws Exception {
        String r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "T", "email", "companion-" + UUID.randomUUID() + "@example.com", "password", "password123"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        token = json.readTree(r).get("token").asText();
    }

    @Test
    void phase9TypesAreValidatedOnCreateUpdateAndSyncAndOlderTypesKeepTheirRules() throws Exception {
        Map<String, Object> badBlock = Map.of("blocks", List.of(Map.of("date", "2026-03-16", "text", "x", "done", false)));
        rec("planner_note", "2026-03-09", badBlock)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("blocks")));

        Map<String, Object> memory = new LinkedHashMap<>(Map.of("text", "tea", "pinned", false, "archived", false, "useAsContext", false));
        memory.put("tags", List.of("t".repeat(31)));
        rec("memory", null, memory)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("tags")));

        rec("conversation", null, Map.of("archived", false))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("messages")));

        String created = rec("planner_note", "2026-03-09", Map.of("focus", "  rest  ",
                        "blocks", List.of(Map.of("date", "2026-03-15", "text", " walk ", "done", true))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.focus").value("rest"))
                .andExpect(jsonPath("$.data.blocks[0].text").value("walk"))
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(created).get("id").asText();

        mvc.perform(put("/api/records/planner_note/" + id).header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("date", "2026-03-10", "data", Map.of()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("date")));

        Map<String, Object> item = new LinkedHashMap<>();
        item.put("type", "planner_note");
        item.put("date", "2026-03-09");
        item.put("data", badBlock);
        mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("items", List.of(item)))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("blocks")));

        rec("note", "2026-03-10", Map.of("kind", "text", "body", "just text")).andExpect(status().isOk());
        rec("note", "2026-03-10", Map.of("kind", "memo", "title", "x"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error", containsString("kind")));
        rec("task", "2026-03-10", Map.of("title", "Buy milk")).andExpect(status().isOk());
    }

    @ParameterizedTest(name = "{0}: invalid data gets the same named-field 400 on create, update and sync")
    @ValueSource(strings = {"conversation", "memory", "planner_note"})
    void invalidFixturesFailIdenticallyOnAllWritePaths(String type) throws Exception {
        Fixture f = fixture(type);
        UUID id = id(assertOk(postRecord(type, body(null, f.date(), f.valid()))));
        JsonNode before = list(type);

        for (Bad bad : f.bad()) {
            JsonNode created = assertNamedError(postRecord(type, body(null, bad.date(), bad.data())), 400, bad.field());
            JsonNode updated = assertNamedError(putRecord(type, id, body(null, bad.date(), bad.data())), 400, bad.field());
            JsonNode synced = assertNamedError(sync(syncItem(type, "bad-" + UUID.randomUUID(), bad.date(), bad.data())), 400, bad.field());
            assertEquals(created, updated, bad.field());
            assertEquals(created, synced, bad.field());
        }
        assertEquals(before, list(type), "a rejected write must not create or change a record");
    }

    @ParameterizedTest(name = "{0}: valid data is stored with identical normalization on create, update and sync")
    @ValueSource(strings = {"conversation", "memory", "planner_note"})
    void validFixtureNormalizesIdenticallyOnAllWritePaths(String type) throws Exception {
        Fixture f = fixture(type);
        JsonNode expected = json.valueToTree(f.normalized());

        JsonNode created = assertOk(postRecord(type, body(null, f.date(), f.valid())));
        JsonNode updated = assertOk(putRecord(type, id(created), body(null, f.date(), f.valid())));
        JsonNode synced = syncedRecords(sync(syncItem(type, "ok-" + UUID.randomUUID(), f.date(), f.valid())), 1).get(0);

        for (JsonNode r : List.of(created, updated, synced)) {
            assertEquals(type, r.get("type").asText());
            assertEquals(expected, r.get("data"));
        }
        assertEquals(2, list(type).size());
    }

    @ParameterizedTest(name = "{0}: a clientId retry returns the existing record on create and sync")
    @ValueSource(strings = {"conversation", "memory", "planner_note"})
    void clientIdRetryReturnsTheExistingRecord(String type) throws Exception {
        Fixture f = fixture(type);
        String clientId = type + "-" + UUID.randomUUID();

        JsonNode first = assertOk(postRecord(type, body(clientId, f.date(), f.valid())));
        JsonNode retry = assertOk(postRecord(type, body(clientId, f.date(), f.valid())));
        JsonNode syncRetry = syncedRecords(sync(syncItem(type, clientId, f.date(), f.valid())), 1).get(0);
        assertEquals(clientId, first.get("clientId").asText());
        assertEquals(withoutTimestamps(first), withoutTimestamps(retry));
        assertEquals(withoutTimestamps(first), withoutTimestamps(syncRetry));

        String syncClientId = type + "-sync-" + UUID.randomUUID();
        JsonNode syncFirst = syncedRecords(sync(syncItem(type, syncClientId, f.date(), f.valid())), 1).get(0);
        JsonNode syncAgain = syncedRecords(sync(syncItem(type, syncClientId, f.date(), f.valid())), 1).get(0);
        assertEquals(withoutTimestamps(syncFirst), withoutTimestamps(syncAgain));

        JsonNode stored = list(type);
        assertEquals(2, stored.size());
        Set<String> ids = new HashSet<>();
        stored.forEach(r -> ids.add(r.get("id").asText()));
        assertEquals(Set.of(id(first).toString(), id(syncFirst).toString()), ids);
    }

    @ParameterizedTest(name = "{0}: the 256 KiB data limit is enforced identically on create, update and sync")
    @ValueSource(strings = {"conversation", "memory", "planner_note"})
    void dataSizeLimitHasCreateUpdateSyncParity(String type) throws Exception {
        Fixture f = fixture(type);
        Map<String, Object> atLimit = paddedTo(f.valid(), MAX_DATA_BYTES);
        assertEquals(MAX_DATA_BYTES, json.writeValueAsBytes(atLimit).length);

        UUID id = id(assertOk(postRecord(type, body(null, f.date(), atLimit))));
        assertOk(putRecord(type, id, body(null, f.date(), atLimit)));
        syncedRecords(sync(syncItem(type, "limit-" + UUID.randomUUID(), f.date(), atLimit)), 1);
        JsonNode before = list(type);

        Map<String, Object> overLimit = new LinkedHashMap<>(atLimit);
        overLimit.put(PADDING_FIELD, atLimit.get(PADDING_FIELD) + "x");
        assertEquals(MAX_DATA_BYTES + 1, json.writeValueAsBytes(overLimit).length);

        JsonNode created = assertNamedError(postRecord(type, body(null, f.date(), overLimit)), 413, "data");
        JsonNode updated = assertNamedError(putRecord(type, id, body(null, f.date(), overLimit)), 413, "data");
        JsonNode synced = assertNamedError(sync(syncItem(type, "over-" + UUID.randomUUID(), f.date(), overLimit)), 413, "data");
        assertEquals(created, updated);
        assertEquals(created, synced);
        assertEquals(before, list(type));
    }

    @Test
    void prePhase9TypesStillUseTheirOriginalValidatorsOnAllWritePaths() throws Exception {
        Map<String, Object> note = Map.of("kind", "text", "body", "just text");
        UUID noteId = id(assertOk(postRecord("note", body(null, "2026-03-10", note))));
        assertOk(putRecord("note", noteId, body(null, "2026-03-10", note)));
        syncedRecords(sync(syncItem("note", "note-" + UUID.randomUUID(), "2026-03-10", note)), 1);

        Map<String, Object> badNote = Map.of("kind", "memo", "title", "x");
        JsonNode noteCreate = assertNamedError(postRecord("note", body(null, "2026-03-10", badNote)), 400, "kind");
        JsonNode noteUpdate = assertNamedError(putRecord("note", noteId, body(null, "2026-03-10", badNote)), 400, "kind");
        JsonNode noteSync = assertNamedError(sync(syncItem("note", "note-" + UUID.randomUUID(), "2026-03-10", badNote)), 400, "kind");
        assertEquals(noteCreate, noteUpdate);
        assertEquals(noteCreate, noteSync);

        Map<String, Object> wellness = Map.of("energy", 3, "sleepHours", 7.5, "mood", "calm");
        JsonNode log = assertOk(postRecord("wellness_log", body(null, "2026-03-10", wellness)));
        assertEquals(json.valueToTree(wellness), log.get("data"));
        assertOk(putRecord("wellness_log", id(log), body(null, "2026-03-10", wellness)));
        syncedRecords(sync(syncItem("wellness_log", "well-" + UUID.randomUUID(), "2026-03-11", wellness)), 1);

        Map<String, Object> badWellness = Map.of("energy", 6);
        JsonNode wCreate = assertNamedError(postRecord("wellness_log", body(null, "2026-03-10", badWellness)), 400, "energy");
        JsonNode wUpdate = assertNamedError(putRecord("wellness_log", id(log), body(null, "2026-03-10", badWellness)), 400, "energy");
        JsonNode wSync = assertNamedError(sync(syncItem("wellness_log", "well-" + UUID.randomUUID(), "2026-03-10", badWellness)), 400, "energy");
        assertEquals(wCreate, wUpdate);
        assertEquals(wCreate, wSync);
    }

    // ---- fixtures ----

    private record Bad(String date, Map<String, Object> data, String field) {}

    private record Fixture(String date, Map<String, Object> valid, Map<String, Object> normalized, List<Bad> bad) {}

    private static Fixture fixture(String type) {
        return switch (type) {
            case "conversation" -> {
                Map<String, Object> msg = Map.of("role", "user", "text", "  hi bunny  ", "mid", MID, "at", "2026-03-10T08:00:00Z");
                Map<String, Object> normalizedMsg = Map.of("role", "user", "text", "hi bunny", "mid", MID, "at", "2026-03-10T08:00:00Z");
                yield new Fixture(null,
                        Map.of("title", " Morning chat ", "archived", false, "messages", List.of(msg)),
                        Map.of("title", "Morning chat", "archived", false, "messages", List.of(normalizedMsg)),
                        List.of(
                                new Bad(null, Map.of("archived", false, "messages", List.of(with(msg, "role", "system"))), "messages role"),
                                new Bad(null, Map.of("archived", false, "messages", List.of(msg, msg)), "messages mid"),
                                new Bad(null, Map.of("archived", "no", "messages", List.of(msg)), "conversation archived")));
            }
            case "memory" -> {
                Map<String, Object> valid = Map.of("text", "  likes mint tea  ", "category", "preference", "tags", List.of(" tea "),
                        "pinned", true, "archived", false, "useAsContext", true);
                yield new Fixture(null, valid,
                        Map.of("text", "likes mint tea", "category", "preference", "tags", List.of("tea"),
                                "pinned", true, "archived", false, "useAsContext", true),
                        List.of(
                                new Bad(null, with(valid, "category", "mood"), "memory category"),
                                new Bad(null, with(valid, "text", "x".repeat(CompanionRules.MAX_MEMORY_TEXT + 1)), "memory text"),
                                new Bad(null, without(valid, "useAsContext"), "memory useAsContext")));
            }
            case "planner_note" -> {
                Map<String, Object> block = Map.of("date", "2026-03-11", "text", " stretch ", "done", false);
                Map<String, Object> valid = Map.of("focus", "  rest more  ", "blocks", List.of(block));
                yield new Fixture(MONDAY, valid,
                        Map.of("focus", "rest more", "blocks", List.of(Map.of("date", "2026-03-11", "text", "stretch", "done", false))),
                        List.of(
                                new Bad("2026-03-10", valid, "planner_note date"),
                                new Bad(MONDAY, Map.of("blocks", List.of(with(block, "date", "2026-03-16"))), "blocks date"),
                                new Bad(MONDAY, Map.of("focus", "x".repeat(CompanionRules.MAX_FOCUS + 1)), "planner_note focus")));
            }
            default -> throw new IllegalArgumentException(type);
        };
    }

    private static Map<String, Object> with(Map<String, Object> base, String key, Object value) {
        Map<String, Object> m = new LinkedHashMap<>(base);
        m.put(key, value);
        return m;
    }

    private static Map<String, Object> without(Map<String, Object> base, String key) {
        Map<String, Object> m = new LinkedHashMap<>(base);
        m.remove(key);
        return m;
    }

    private Map<String, Object> paddedTo(Map<String, Object> base, int targetBytes) throws Exception {
        Map<String, Object> padded = new LinkedHashMap<>(base);
        padded.put(PADDING_FIELD, "");
        int unpaddedBytes = json.writeValueAsBytes(padded).length;
        assertTrue(unpaddedBytes <= targetBytes);
        padded.put(PADDING_FIELD, "x".repeat(targetBytes - unpaddedBytes));
        return padded;
    }

    // ---- requests ----

    private ResultActions rec(String type, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        if (date != null) body.put("date", date);
        body.put("data", data);
        return mvc.perform(post("/api/records/" + type)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    private String body(String clientId, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        if (clientId != null) body.put("clientId", clientId);
        if (date != null) body.put("date", date);
        body.put("data", data);
        return json.writeValueAsString(body);
    }

    private static Map<String, Object> syncItem(String type, String clientId, String date, Map<String, Object> data) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("type", type);
        item.put("clientId", clientId);
        if (date != null) item.put("date", date);
        item.put("data", data);
        return item;
    }

    private MvcResult postRecord(String type, String body) throws Exception {
        return mvc.perform(post("/api/records/" + type).header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private MvcResult putRecord(String type, UUID id, String body) throws Exception {
        return mvc.perform(put("/api/records/" + type + "/" + id).header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private MvcResult sync(Map<String, Object> item) throws Exception {
        return mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("items", List.of(item))))).andReturn();
    }

    private JsonNode list(String type) throws Exception {
        MvcResult r = mvc.perform(get("/api/records/" + type).header("Authorization", "Bearer " + token)).andReturn();
        assertEquals(200, r.getResponse().getStatus());
        return read(r);
    }

    // ---- assertions ----

    private JsonNode assertOk(MvcResult result) throws Exception {
        assertEquals(200, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        return read(result);
    }

    private JsonNode syncedRecords(MvcResult result, int size) throws Exception {
        JsonNode records = assertOk(result).get("records");
        assertEquals(size, records.size());
        return records;
    }

    private JsonNode assertNamedError(MvcResult result, int status, String field) throws Exception {
        assertEquals(status, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        JsonNode response = read(result);
        Set<String> names = new HashSet<>();
        response.fieldNames().forEachRemaining(names::add);
        assertEquals(Set.of("error"), names, response.toString());
        assertTrue(response.get("error").asText().contains(field), response.toString());
        return response;
    }

    /** A fresh save echoes nanosecond timestamps; a re-read row has the database's microsecond precision. */
    private static JsonNode withoutTimestamps(JsonNode record) {
        com.fasterxml.jackson.databind.node.ObjectNode copy = record.deepCopy();
        copy.remove(List.of("createdAt", "updatedAt"));
        return copy;
    }

    private static UUID id(JsonNode record) {
        return UUID.fromString(record.get("id").asText());
    }

    private JsonNode read(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }
}
