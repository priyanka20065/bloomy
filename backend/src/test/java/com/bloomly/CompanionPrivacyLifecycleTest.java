package com.bloomly;

import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Phase 9 privacy lifecycle: JWT enforcement on companion records and chat, export contents, and account deletion.
 * Validates Requirements 14.1, 14.2, 14.3, 14.6, 18.14.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class CompanionPrivacyLifecycleTest {

    private static final List<String> COMPANION_TYPES = List.of("conversation", "memory", "planner_note");
    private static final String MONDAY = "2026-03-09";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired RecRepository records;

    record Session(String token, UUID userId) {}

    /** One record id per Phase 9 type, plus the normalized data the server stored for it. */
    record Seeded(Map<String, UUID> ids, Map<String, JsonNode> data) {}

    @Test
    void everyPhaseNineRecordAndChatRequestRequiresValidJwt() throws Exception {
        Session owner = register();
        Seeded seeded = seed(owner, "JWT");
        int recordCount = records.findByUserIdOrderByCreatedAtAsc(owner.userId()).size();

        for (String bad : new String[]{null, "Bearer not-a-jwt", "Bearer " + tamperSignature(owner.token())}) {
            List<MockHttpServletRequestBuilder> requests = new ArrayList<>();
            for (String type : COMPANION_TYPES) {
                UUID id = seeded.ids().get(type);
                String body = json.writeValueAsString(envelope(dateFor(type), validData(type, "UNAUTH")));
                requests.add(get("/api/records/" + type));
                requests.add(post("/api/records/" + type).contentType(MediaType.APPLICATION_JSON).content(body));
                requests.add(put("/api/records/" + type + "/" + id).contentType(MediaType.APPLICATION_JSON).content(body));
                requests.add(delete("/api/records/" + type + "/" + id));
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("type", type);
                item.put("clientId", "jwt-" + UUID.randomUUID());
                item.put("date", dateFor(type));
                item.put("data", validData(type, "UNAUTH"));
                requests.add(post("/api/records/sync").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("items", List.of(item)))));
            }
            requests.add(post("/api/ai/chat").contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of(
                            "message", "hello bunny",
                            "history", List.of(Map.of("role", "user", "text", "earlier")),
                            "memories", List.of("likes mint tea")))));
            // SecurityConfig only permits /api/auth/** and /api/health; /api/ai/status falls under /api/** authenticated.
            requests.add(get("/api/ai/status"));

            for (MockHttpServletRequestBuilder request : requests) {
                if (bad != null) request.header("Authorization", bad);
                MvcResult result = mvc.perform(request).andReturn();
                assertEquals(401, result.getResponse().getStatus(), result.getRequest().getMethod() + " "
                        + result.getRequest().getRequestURI() + " with header " + (bad == null ? "none" : bad));
            }
        }

        assertEquals(recordCount, records.findByUserIdOrderByCreatedAtAsc(owner.userId()).size());
        for (String type : COMPANION_TYPES) {
            JsonNode list = read(mvc.perform(auth(get("/api/records/" + type), owner))
                    .andExpect(status().isOk()).andReturn());
            assertEquals(1, list.size(), type);
            assertEquals(seeded.ids().get(type).toString(), list.get(0).get("id").asText());
            assertEquals(seeded.data().get(type), list.get(0).get("data"), type);
        }
    }

    @Test
    void exportContainsExactlyTheOwnersPhaseNineRecordsWithTheirData() throws Exception {
        Session owner = register();
        Session other = register();
        Seeded mine = seed(owner, "OWNER");
        Seeded theirs = seed(other, "OTHER");

        String export = mvc.perform(auth(get("/api/export"), owner))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        JsonNode root = json.readTree(export);

        Map<String, JsonNode> companion = new HashMap<>();
        for (JsonNode r : root.get("records")) {
            if (COMPANION_TYPES.contains(r.get("type").asText())) companion.put(r.get("id").asText(), r);
        }
        assertEquals(COMPANION_TYPES.size(), companion.size());
        for (String type : COMPANION_TYPES) {
            JsonNode r = companion.get(mine.ids().get(type).toString());
            assertTrue(r != null, type + " missing from export");
            assertEquals(type, r.get("type").asText());
            assertEquals(mine.data().get(type), r.get("data"), type);
        }
        assertEquals(MONDAY, companion.get(mine.ids().get("planner_note").toString()).get("date").asText());

        assertFalse(export.contains(other.userId().toString()));
        theirs.ids().values().forEach(id -> assertFalse(export.contains(id.toString())));
        assertFalse(export.contains("OTHER"));
    }

    @Test
    void accountDeletionRemovesOnlyThatUsersPhaseNineRecords() throws Exception {
        Session doomed = register();
        Session survivor = register();
        Seeded gone = seed(doomed, "DOOMED");
        Seeded kept = seed(survivor, "SURVIVOR");

        mvc.perform(auth(delete("/api/me"), doomed)).andExpect(status().isNoContent());

        assertTrue(records.findByUserIdOrderByCreatedAtAsc(doomed.userId()).isEmpty());
        gone.ids().values().forEach(id -> assertTrue(records.findById(id).isEmpty()));
        mvc.perform(auth(get("/api/me"), doomed)).andExpect(status().isUnauthorized());

        for (String type : COMPANION_TYPES) {
            assertTrue(records.findById(kept.ids().get(type)).isPresent(), type);
            JsonNode list = read(mvc.perform(auth(get("/api/records/" + type), survivor))
                    .andExpect(status().isOk()).andReturn());
            assertEquals(1, list.size(), type);
            assertEquals(kept.ids().get(type).toString(), list.get(0).get("id").asText());
            assertEquals(kept.data().get(type), list.get(0).get("data"), type);
        }

        JsonNode export = read(mvc.perform(auth(get("/api/export"), survivor))
                .andExpect(status().isOk()).andReturn());
        Map<String, String> exported = new HashMap<>();
        export.get("records").forEach(r -> exported.put(r.get("id").asText(), r.get("type").asText()));
        Map<String, String> expected = new HashMap<>();
        kept.ids().forEach((type, id) -> expected.put(id.toString(), type));
        assertEquals(expected, exported);
    }

    /** Creates one valid conversation, memory and planner_note for the user, tagged with {@code marker}. */
    private Seeded seed(Session session, String marker) throws Exception {
        Map<String, UUID> ids = new LinkedHashMap<>();
        Map<String, JsonNode> data = new LinkedHashMap<>();
        for (String type : COMPANION_TYPES) {
            MvcResult result = mvc.perform(auth(post("/api/records/" + type), session)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(envelope(dateFor(type), validData(type, marker)))))
                    .andReturn();
            assertEquals(200, result.getResponse().getStatus(), type + ": " + result.getResponse().getContentAsString());
            JsonNode created = read(result);
            ids.put(type, UUID.fromString(created.get("id").asText()));
            data.put(type, created.get("data"));
        }
        return new Seeded(ids, data);
    }

    private static String dateFor(String type) {
        return type.equals("planner_note") ? MONDAY : null;
    }

    private static Map<String, Object> validData(String type, String marker) {
        return switch (type) {
            case "conversation" -> Map.of("title", "Chat " + marker, "archived", false, "messages", List.of(
                    Map.of("role", "user", "text", "hi bunny " + marker, "mid", UUID.randomUUID().toString(),
                            "at", "2026-03-10T08:00:00Z"),
                    Map.of("role", "assistant", "text", "hello " + marker, "mid", UUID.randomUUID().toString(),
                            "at", "2026-03-10T08:00:05Z")));
            case "memory" -> Map.of("text", "likes mint tea " + marker, "category", "preference",
                    "tags", List.of("tea"), "pinned", true, "archived", false, "useAsContext", true);
            case "planner_note" -> Map.of("focus", "rest " + marker, "blocks", List.of(
                    Map.of("date", "2026-03-11", "text", "stretch " + marker, "done", false)));
            default -> throw new IllegalArgumentException(type);
        };
    }

    private Session register() throws Exception {
        MvcResult result = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "name", "Companion Privacy",
                                "email", "companion-privacy-" + UUID.randomUUID() + "@example.com",
                                "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        JsonNode response = read(result);
        return new Session(response.get("token").asText(), UUID.fromString(response.at("/user/id").asText()));
    }

    /** Changes one character inside the signature so it no longer matches the header and payload. */
    private static String tamperSignature(String token) {
        int index = token.lastIndexOf('.') + 5;
        char replacement = token.charAt(index) == 'A' ? 'B' : 'A';
        return token.substring(0, index) + replacement + token.substring(index + 1);
    }

    private static Map<String, Object> envelope(String date, Map<String, Object> data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("date", date);
        body.put("data", data);
        return body;
    }

    private static <T extends MockHttpServletRequestBuilder> T auth(T request, Session session) {
        request.header("Authorization", "Bearer " + session.token());
        return request;
    }

    private JsonNode read(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }
}
