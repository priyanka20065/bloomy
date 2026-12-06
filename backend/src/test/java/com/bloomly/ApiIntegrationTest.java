package com.bloomly;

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

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class ApiIntegrationTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    record Session(String token, String email) {}

    private String body(Object o) throws Exception {
        return json.writeValueAsString(o);
    }

    private MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder b, Session s) {
        return b.header("Authorization", "Bearer " + s.token());
    }

    private JsonNode read(MvcResult r) throws Exception {
        return json.readTree(r.getResponse().getContentAsString());
    }

    private Session register() throws Exception {
        String email = "u" + UUID.randomUUID() + "@Example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("name", "Test", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        return new Session(read(r).get("token").asText(), email.toLowerCase());
    }

    private JsonNode createRecord(Session s, String type, String clientId, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> in = new java.util.HashMap<>();
        in.put("clientId", clientId);
        in.put("date", date);
        in.put("data", data);
        return read(mvc.perform(auth(post("/api/records/" + type), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(in))).andExpect(status().isOk()).andReturn());
    }

    @Test
    void healthIsPublic() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ok"));
    }

    @Test
    void protectedEndpointsRejectMissingOrBadToken() throws Exception {
        mvc.perform(get("/api/me")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/me").header("Authorization", "Bearer not.a.token")).andExpect(status().isUnauthorized());
    }

    @Test
    void registerLoginAndDuplicates() throws Exception {
        Session s = register();
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("email", s.email().toUpperCase(), "password", "password123"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.user.email").value(s.email()));
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("name", "Dup", "email", s.email().toUpperCase(), "password", "password123"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").isNotEmpty());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("email", s.email(), "password", "wrong-password"))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void registerValidation() throws Exception {
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("name", "A", "email", "a@b.com", "password", "short"))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").isNotEmpty());
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("name", "A", "email", "not-an-email", "password", "password123"))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void getAndUpdateMe() throws Exception {
        Session s = register();
        mvc.perform(auth(get("/api/me"), s)).andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value(s.email())).andExpect(jsonPath("$.passwordHash").doesNotExist());
        mvc.perform(auth(put("/api/me"), s).contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("name", "New Name", "profile", Map.of("bunny", "pink")))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("New Name"))
                .andExpect(jsonPath("$.profile.bunny").value("pink"));
        mvc.perform(auth(get("/api/me"), s)).andExpect(jsonPath("$.profile.bunny").value("pink"));
    }

    private MvcResult patchProfile(Session s, Object o) throws Exception {
        return mvc.perform(auth(patch("/api/me/profile"), s).contentType(MediaType.APPLICATION_JSON).content(body(o))).andReturn();
    }

    private void assertPatch(Session s, Object o, int status, String errorContains) throws Exception {
        MvcResult r = patchProfile(s, o);
        assertEquals(status, r.getResponse().getStatus());
        assertTrue(read(r).get("error").asText().contains(errorContains), r.getResponse().getContentAsString());
    }

    @Test
    void patchProfileMergesAndRemovesKeys() throws Exception {
        Session s = register();
        mvc.perform(auth(put("/api/me"), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(Map.of("profile", Map.of("bunny", "pink", "age", 30))))).andExpect(status().isOk());
        MvcResult r = patchProfile(s, Map.of("onboardingStep", 2, "goals", java.util.List.of("sleep", "water")));
        assertEquals(200, r.getResponse().getStatus());
        JsonNode p = read(r).get("profile");
        assertEquals("pink", p.get("bunny").asText());
        assertEquals(30, p.get("age").asInt());
        assertEquals(2, p.get("onboardingStep").asInt());
        assertEquals(2, p.get("goals").size());
        java.util.Map<String, Object> rm = new java.util.HashMap<>();
        rm.put("age", null);
        assertEquals(200, patchProfile(s, rm).getResponse().getStatus());
        mvc.perform(auth(get("/api/me"), s)).andExpect(jsonPath("$.profile.age").doesNotExist())
                .andExpect(jsonPath("$.profile.bunny").value("pink"))
                .andExpect(jsonPath("$.profile.onboardingStep").value(2));
    }

    @Test
    void profileValidation() throws Exception {
        Session s = register();
        assertPatch(s, Map.of("age", 5), 400, "age");
        assertPatch(s, Map.of("age", 30.5), 400, "age");
        assertPatch(s, Map.of("lastPeriodStart", java.time.LocalDate.now().plusDays(1).toString()), 400, "lastPeriodStart");
        assertPatch(s, Map.of("wakeTime", "7am"), 400, "wakeTime");
        assertPatch(s, Map.of("bedTime", "24:00"), 400, "bedTime");
        assertPatch(s, Map.of("onboardingCompleted", "yes"), 400, "onboardingCompleted");
        assertPatch(s, Map.of("bad-key", 1), 400, "bad-key");
        assertPatch(s, Map.of("blob", "x".repeat(70 * 1024)), 413, "too large");
        // PUT shares the rules
        mvc.perform(auth(put("/api/me"), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(Map.of("profile", Map.of("waterGoalMl", 10)))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("waterGoalMl")));
        // valid values and unknown keys pass
        assertEquals(200, patchProfile(s, Map.of("age", 28, "heightCm", 165.5, "wakeTime", "06:30", "bedTime", "23:00",
                "lastPeriodStart", "2025-01-01", "onboardingCompleted", true, "futureKey", Map.of("a", 1))).getResponse().getStatus());
        // nothing invalid was stored
        mvc.perform(auth(get("/api/me"), s)).andExpect(jsonPath("$.profile.age").value(28));
    }
    @Test
    void recordCrudAndDateFilter() throws Exception {
        Session s = register();
        JsonNode a = createRecord(s, "water", null, "2025-01-10", Map.of("ml", 250));
        createRecord(s, "water", null, "2025-02-10", Map.of("ml", 300));
        createRecord(s, "mood", null, "2025-01-10", Map.of("score", 4));

        assertEquals(2, read(mvc.perform(auth(get("/api/records/water"), s)).andExpect(status().isOk()).andReturn()).size());
        JsonNode jan = read(mvc.perform(auth(get("/api/records/water?from=2025-01-01&to=2025-01-31"), s)).andReturn());
        assertEquals(1, jan.size());
        assertEquals(250, jan.get(0).get("data").get("ml").asInt());
        assertEquals(1, read(mvc.perform(auth(get("/api/records/water?from=2025-01-10&to=2025-01-10"), s)).andReturn()).size());
        assertEquals(1, read(mvc.perform(auth(get("/api/records/water?from=2025-02-01"), s)).andReturn()).size());
        assertEquals(1, read(mvc.perform(auth(get("/api/records/water?to=2025-01-31"), s)).andReturn()).size());

        String id = a.get("id").asText();
        mvc.perform(auth(put("/api/records/water/" + id), s).contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("date", "2025-01-11", "data", Map.of("ml", 500)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.ml").value(500))
                .andExpect(jsonPath("$.date").value("2025-01-11"));
        mvc.perform(auth(delete("/api/records/water/" + id), s)).andExpect(status().isNoContent());
        assertEquals(1, read(mvc.perform(auth(get("/api/records/water"), s)).andReturn()).size());
    }

    @Test
    void usersCannotTouchEachOthersRecords() throws Exception {
        Session a = register();
        Session b = register();
        String id = createRecord(a, "note", null, "2025-03-01", Map.of("kind", "text", "body", "private")).get("id").asText();

        mvc.perform(auth(put("/api/records/note/" + id), b).contentType(MediaType.APPLICATION_JSON)
                .content(body(Map.of("data", Map.of("kind", "text", "body", "hacked"))))).andExpect(status().isNotFound());
        mvc.perform(auth(delete("/api/records/note/" + id), b)).andExpect(status().isNotFound());
        assertEquals(0, read(mvc.perform(auth(get("/api/records/note"), b)).andReturn()).size());
        assertEquals("private", read(mvc.perform(auth(get("/api/records/note"), a)).andReturn())
                .get(0).get("data").get("body").asText());
    }

    @Test
    void syncIsIdempotent() throws Exception {
        Session s = register();
        String cid = "client-" + UUID.randomUUID();
        Map<String, Object> req = Map.of("items", java.util.List.of(
                Map.of("type", "meal", "clientId", cid, "date", "2025-04-01", "data", Map.of("mealType", "lunch", "name", "Dal", "kcal", 400))));
        JsonNode first = read(mvc.perform(auth(post("/api/records/sync"), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(req))).andExpect(status().isOk()).andReturn());
        JsonNode second = read(mvc.perform(auth(post("/api/records/sync"), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(req))).andExpect(status().isOk()).andReturn());
        assertEquals(first.get("records").get(0).get("id"), second.get("records").get(0).get("id"));
        assertEquals(1, read(mvc.perform(auth(get("/api/records/meal"), s)).andReturn()).size());
    }

    @Test
    void clientIdLengthBoundaryAppliesToCreateAndSync() throws Exception {
        Session s = register();
        String createClientId = "c".repeat(96);
        JsonNode created = createRecord(s, "client_id_probe", createClientId, "2025-04-02", Map.of("source", "create"));
        assertEquals(createClientId, created.get("clientId").asText());

        String syncClientId = "s".repeat(96);
        Map<String, Object> sync = Map.of("items", java.util.List.of(
                Map.of("type", "client_id_probe", "clientId", syncClientId, "date", "2025-04-03",
                        "data", Map.of("source", "sync"))));
        JsonNode synced = read(mvc.perform(auth(post("/api/records/sync"), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(sync))).andExpect(status().isOk()).andReturn());
        assertEquals(syncClientId, synced.get("records").get(0).get("clientId").asText());

        String tooLong = "x".repeat(97);
        mvc.perform(auth(post("/api/records/client_id_probe"), s).contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("clientId", tooLong, "date", "2025-04-04", "data", Map.of()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("clientId")));
    }

    @Test
    void syncPersists96CharacterClientIdUntruncated() throws Exception {
        Session s = register();
        String clientId = "a".repeat(96);
        Map<String, Object> sync = Map.of("items", java.util.List.of(
                Map.of("type", "sync_id_probe", "clientId", clientId, "date", "2025-04-07",
                        "data", Map.of("source", "sync"))));
        mvc.perform(auth(post("/api/records/sync"), s).contentType(MediaType.APPLICATION_JSON)
                .content(body(sync))).andExpect(status().isOk());
        JsonNode stored = read(mvc.perform(auth(get("/api/records/sync_id_probe"), s))
                .andExpect(status().isOk()).andReturn());
        assertEquals(1, stored.size());
        assertEquals(clientId, stored.get(0).get("clientId").asText());
    }

    @Test
    void syncRejects97CharacterClientIdWithNamedFieldAndPersistsNothing() throws Exception {
        Session s = register();
        Map<String, Object> sync = Map.of("items", java.util.List.of(
                Map.of("type", "sync_id_probe", "clientId", "b".repeat(97), "date", "2025-04-08",
                        "data", Map.of("source", "sync"))));
        mvc.perform(auth(post("/api/records/sync"), s).contentType(MediaType.APPLICATION_JSON)
                        .content(body(sync)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("items[0].clientId")));
        assertEquals(0, read(mvc.perform(auth(get("/api/records/sync_id_probe"), s))
                .andExpect(status().isOk()).andReturn()).size());
    }

    @Test
    void medicineLogClientIdsPersistExactlyAndScheduledRetryIsIdempotent() throws Exception {
        Session s = register();
        String medicineId = "123e4567-e89b-12d3-a456-426614174000";
        String scheduledClientId = "medicine-log:" + medicineId + ":2026-03-11:08:15";
        String asNeededClientId = "medicine-log:" + medicineId
                + ":as-needed:123e4567-e89b-12d3-a456-426614174001";
        assertEquals(66, scheduledClientId.length());
        assertEquals(96, asNeededClientId.length());

        JsonNode scheduled = createRecord(s, "client_id_probe", scheduledClientId, "2025-04-05",
                Map.of("status", "first"));
        JsonNode retry = createRecord(s, "client_id_probe", scheduledClientId, "2025-04-06",
                Map.of("status", "retry"));
        assertEquals(scheduled.get("id"), retry.get("id"));
        assertEquals("2025-04-05", retry.get("date").asText());
        assertEquals("first", retry.get("data").get("status").asText());

        JsonNode asNeeded = createRecord(s, "client_id_probe", asNeededClientId, "2025-04-05",
                Map.of("status", "taken"));
        assertEquals(asNeededClientId, asNeeded.get("clientId").asText());

        JsonNode stored = read(mvc.perform(auth(get("/api/records/client_id_probe"), s))
                .andExpect(status().isOk()).andReturn());
        java.util.Set<String> storedClientIds = new java.util.HashSet<>();
        stored.forEach(record -> storedClientIds.add(record.get("clientId").asText()));
        assertEquals(java.util.Set.of(scheduledClientId, asNeededClientId), storedClientIds);
    }

    @Test
    void representativeLegacyClientIdsRemainValid() throws Exception {
        Session s = register();
        java.util.List<String> legacyClientIds = java.util.List.of(
                UUID.randomUUID().toString(),
                "client-" + UUID.randomUUID(),
                "life-" + UUID.randomUUID());

        for (int i = 0; i < legacyClientIds.size(); i++) {
            String clientId = legacyClientIds.get(i);
            assertTrue(clientId.length() <= 64);
            assertEquals(clientId, createRecord(s, "client_id_legacy", clientId, "2025-04-07",
                    Map.of("position", i)).get("clientId").asText());
        }

        JsonNode stored = read(mvc.perform(auth(get("/api/records/client_id_legacy"), s))
                .andExpect(status().isOk()).andReturn());
        java.util.Set<String> storedClientIds = new java.util.HashSet<>();
        stored.forEach(record -> storedClientIds.add(record.get("clientId").asText()));
        assertEquals(new java.util.HashSet<>(legacyClientIds), storedClientIds);
    }

    @Test
    void badInputReturnsJson400() throws Exception {
        Session s = register();
        mvc.perform(auth(get("/api/records/Bad-Type"), s)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").isNotEmpty());
        mvc.perform(auth(post("/api/records/water"), s).contentType(MediaType.APPLICATION_JSON).content("{not json"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").isNotEmpty());
        mvc.perform(auth(put("/api/records/water/not-a-uuid"), s).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").isNotEmpty());
        mvc.perform(auth(get("/api/records/water?from=yesterday"), s)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").isNotEmpty());
        mvc.perform(auth(post("/api/records/water"), s).contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"31/12/2025\"}")).andExpect(status().isBadRequest());
    }

    @Test
    void oversizedDataIsRejected() throws Exception {
        Session s = register();
        mvc.perform(auth(post("/api/records/note"), s).contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("data", Map.of("text", "x".repeat(300 * 1024))))))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error").isNotEmpty());
    }

    @Test
    void exportHasUserAndRecordsWithoutPasswordHash() throws Exception {
        Session s = register();
        createRecord(s, "water", null, "2025-05-01", Map.of("ml", 200));
        MvcResult r = mvc.perform(auth(get("/api/export"), s)).andExpect(status().isOk()).andReturn();
        String raw = r.getResponse().getContentAsString();
        assertFalse(raw.toLowerCase().contains("passwordhash"));
        JsonNode n = json.readTree(raw);
        assertEquals(s.email(), n.get("user").get("email").asText());
        assertEquals(1, n.get("records").size());
    }

    @Test
    void deleteAccountInvalidatesToken() throws Exception {
        Session s = register();
        createRecord(s, "water", null, "2025-06-01", Map.of("ml", 100));
        mvc.perform(auth(delete("/api/me"), s)).andExpect(status().isNoContent());
        mvc.perform(auth(get("/api/me"), s)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(body(Map.of("email", s.email(), "password", "password123")))).andExpect(status().isUnauthorized());
    }

    private void assertRecord400(Session s, String type, String date, Object data, String errorContains) throws Exception {
        Map<String, Object> in = new java.util.HashMap<>();
        in.put("date", date);
        in.put("data", data);
        mvc.perform(auth(post("/api/records/" + type), s).contentType(MediaType.APPLICATION_JSON).content(body(in)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString(errorContains)));
    }
    private static Map<String, Object> item(String name, double kcal, double protein) {
        Map<String, Object> m = new java.util.HashMap<>();
        m.put("name", name); m.put("servings", 1); m.put("kcal", kcal); m.put("protein", protein);
        m.put("carbs", 10); m.put("fat", 2); m.put("fiber", 1);
        return m;
    }
    @Test
    void mealValidation() throws Exception {
        Session s = register();
        String d = "2025-05-01";
        // legacy scanner payload still validates
        createRecord(s, "meal", null, d, Map.of("mealType", "lunch", "name", "Avocado", "kcal", 485, "protein", 24, "carbs", 38, "fat", 22));
        // full payload with consistent totals (within rounding)
        Map<String, Object> full = new java.util.HashMap<>();
        full.put("mealType", "breakfast"); full.put("name", "Poha"); full.put("source", "database"); full.put("time", "08:30");
        full.put("items", java.util.List.of(item("Poha", 250, 5), item("Chai", 100, 3)));
        full.put("kcal", 351); full.put("protein", 8); full.put("carbs", 20); full.put("fat", 4); full.put("fiber", 2);
        createRecord(s, "meal", null, d, full);
        Map<String, Object> bad = new java.util.HashMap<>(full);
        bad.put("kcal", 900);
        assertRecord400(s, "meal", d, bad, "sum of its items");
        bad = new java.util.HashMap<>(full); bad.put("mealType", "brunch");
        assertRecord400(s, "meal", d, bad, "mealType");
        bad = new java.util.HashMap<>(full); bad.put("name", "x".repeat(121));
        assertRecord400(s, "meal", d, bad, "name");
        bad = new java.util.HashMap<>(full); bad.put("source", "magic");
        assertRecord400(s, "meal", d, bad, "source");
        bad = new java.util.HashMap<>(full); bad.put("time", "8am");
        assertRecord400(s, "meal", d, bad, "time");
        bad = new java.util.HashMap<>(full); bad.put("photo", "data:x");
        assertRecord400(s, "meal", d, bad, "photo");
        bad = new java.util.HashMap<>(full); bad.put("items", java.util.Collections.nCopies(31, item("a", 1, 0))); bad.put("kcal", 31);
        assertRecord400(s, "meal", d, bad, "at most 30");
        Map<String, Object> big = item("Feast", 5001, 0);
        bad = new java.util.HashMap<>(full); bad.put("items", java.util.List.of(big)); bad.put("kcal", 5001);
        assertRecord400(s, "meal", d, bad, "kcal");
        Map<String, Object> badServ = item("Feast", 100, 0); badServ.put("servings", 21);
        bad = new java.util.HashMap<>(full); bad.put("items", java.util.List.of(badServ)); bad.put("kcal", 100);
        assertRecord400(s, "meal", d, bad, "servings");
        assertRecord400(s, "meal", d, Map.of("mealType", "lunch", "name", "x"), "kcal");
        assertRecord400(s, "meal", d, Map.of("mealType", "lunch", "name", "x", "kcal", -1), "kcal");
        assertRecord400(s, "meal", null, Map.of("mealType", "lunch", "name", "x", "kcal", 1), "date");
    }
    @Test
    void waterAndReminderValidation() throws Exception {
        Session s = register();
        createRecord(s, "water", null, "2025-05-01", Map.of("ml", 250));
        assertRecord400(s, "water", "2025-05-01", Map.of("ml", 0), "ml");
        assertRecord400(s, "water", "2025-05-01", Map.of("ml", 5001), "ml");
        assertRecord400(s, "water", "2025-05-01", Map.of("note", "x"), "ml");
        Map<String, Object> ok = Map.of("enabled", true, "everyMin", 90, "from", "08:00", "to", "21:00");
        assertEquals(200, patchProfile(s, Map.of("waterGoalMl", 2500, "waterReminders", ok, "calorieTargetKcal", 1900)).getResponse().getStatus());
        assertPatch(s, Map.of("waterReminders", Map.of("enabled", true, "everyMin", 10, "from", "08:00", "to", "21:00")), 400, "everyMin");
        assertPatch(s, Map.of("waterReminders", Map.of("enabled", true, "everyMin", 241, "from", "08:00", "to", "21:00")), 400, "everyMin");
        assertPatch(s, Map.of("waterReminders", Map.of("enabled", "yes", "everyMin", 60, "from", "08:00", "to", "21:00")), 400, "enabled");
        assertPatch(s, Map.of("waterReminders", Map.of("enabled", true, "everyMin", 60, "from", "8", "to", "21:00")), 400, "from");
        assertPatch(s, Map.of("waterReminders", "daily"), 400, "waterReminders");
        assertPatch(s, Map.of("waterGoalMl", 7000), 400, "waterGoalMl");
        assertPatch(s, Map.of("calorieTargetKcal", 100), 400, "calorieTargetKcal");
        mvc.perform(auth(get("/api/me"), s)).andExpect(jsonPath("$.profile.waterReminders.everyMin").value(90));
    }
    @Test
    void corsPreflightAllowsConfiguredOrigin() throws Exception {
        mvc.perform(options("/api/records/water").header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "authorization,content-type"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
    }
}
