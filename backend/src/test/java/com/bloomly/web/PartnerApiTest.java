package com.bloomly.web;

import com.bloomly.domain.PartnerInvite;
import com.bloomly.domain.PartnerInviteRepository;
import com.bloomly.domain.PartnerLink;
import com.bloomly.domain.PartnerLinkRepository;
import com.bloomly.domain.PartnerMessageRepository;
import com.bloomly.domain.PartnerShareRepository;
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

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class PartnerApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired PartnerInviteRepository invites;
    @Autowired PartnerLinkRepository links;
    @Autowired PartnerShareRepository shares;
    @Autowired PartnerMessageRepository messages;

    record U(String token, UUID id, String name) {}

    private U register(String name) throws Exception {
        String email = "pt" + UUID.randomUUID() + "@example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", name, "email", email, "password", "password123")))).andReturn();
        assertEquals(201, r.getResponse().getStatus());
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new U(n.get("token").asText(), UUID.fromString(n.get("user").get("id").asText()), name);
    }

    private MvcResult call(String method, String url, U who, Object body) throws Exception {
        MockHttpServletRequestBuilder b = switch (method) {
            case "POST" -> post(url);
            case "PUT" -> put(url);
            case "PATCH" -> patch(url);
            case "DELETE" -> delete(url);
            default -> get(url);
        };
        if (who != null) {
            b.header("Authorization", "Bearer " + who.token());
            if (PartnerUnlockTestSupport.needsUnlock(url)) {
                b.header(PartnerLockService.HEADER, PartnerUnlockTestSupport.token(mvc, json, who.token()));
            }
        }
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b).andReturn();
    }

    private JsonNode ok(MvcResult r, int status) throws Exception {
        assertEquals(status, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        String s = r.getResponse().getContentAsString();
        return s.isEmpty() ? null : json.readTree(s);
    }

    private JsonNode okCall(String method, String url, U who, Object body, int status) throws Exception {
        return ok(call(method, url, who, body), status);
    }

    private void expect(String method, String url, U who, Object body, int status) throws Exception {
        MvcResult r = call(method, url, who, body);
        assertEquals(status, r.getResponse().getStatus(), method + " " + url + " -> " + r.getResponse().getContentAsString());
    }

    private U[] linkedPair() throws Exception {
        U a = register("Alice");
        U b = register("Bob");
        String code = okCall("POST", "/api/partner/invite", a, null, 200).get("code").asText();
        okCall("POST", "/api/partner/accept", b, Map.of("code", code), 200);
        return new U[]{a, b};
    }

    private static Map<String, Object> share(boolean mood, boolean notes, boolean cycle, boolean water, boolean steps, boolean tasks) {
        Map<String, Object> m = new HashMap<>();
        m.put("mood", mood);
        m.put("moodNotes", notes);
        m.put("cycle", cycle);
        m.put("water", water);
        m.put("steps", steps);
        m.put("tasks", tasks);
        return m;
    }

    private void rec(U who, String type, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("data", data);
        if (date != null) body.put("date", date);
        expect("POST", "/api/records/" + type, who, body, 200);
    }

    private static Set<String> keys(JsonNode n) {
        Set<String> out = new HashSet<>();
        for (Iterator<String> it = n.fieldNames(); it.hasNext(); ) out.add(it.next());
        return out;
    }

    // ---- link ----

    @Test
    void inviteAcceptAndUnlinkFlow() throws Exception {
        U a = register("Alice");
        U b = register("Bob");
        JsonNode s0 = okCall("GET", "/api/partner", a, null, 200);
        assertFalse(s0.get("linked").asBoolean());
        assertNull(s0.get("invite"));

        JsonNode inv = okCall("POST", "/api/partner/invite", a, null, 200);
        String code = inv.get("code").asText();
        assertTrue(Pattern.matches("[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}", code), code);
        long ttl = Instant.parse(inv.get("expiresAt").asText()).getEpochSecond() - Instant.now().getEpochSecond();
        assertTrue(ttl > 23 * 3600 && ttl <= 24 * 3600, "ttl " + ttl);
        assertEquals(code, okCall("GET", "/api/partner", a, null, 200).get("invite").get("code").asText());

        // a new invite replaces the old one
        String code2 = okCall("POST", "/api/partner/invite", a, null, 200).get("code").asText();
        assertNotEquals(code, code2);
        assertEquals(1, invites.findAll().stream().filter(i -> i.getOwnerId().equals(a.id())).count());
        expect("POST", "/api/partner/accept", b, Map.of("code", code), 400);

        // lower case and spaces are accepted
        JsonNode linked = okCall("POST", "/api/partner/accept", b, Map.of("code", " " + code2.toLowerCase() + " "), 200);
        assertTrue(linked.get("linked").asBoolean());
        assertEquals("Alice", linked.get("partner").get("name").asText());
        assertEquals(0, linked.get("unread").asInt());
        JsonNode mine = linked.get("myShare");
        assertTrue(mine.get("mood").asBoolean());
        for (String k : List.of("moodNotes", "cycle", "water", "steps", "tasks")) assertFalse(mine.get(k).asBoolean(), k);
        assertEquals(keys(mine), keys(linked.get("theirShare")));
        assertEquals("Bob", okCall("GET", "/api/partner", a, null, 200).get("partner").get("name").asText());
        assertTrue(invites.findAll().stream().noneMatch(i -> i.getOwnerId().equals(a.id()) || i.getOwnerId().equals(b.id())));
        UUID linkId = links.findByUser(a.id()).orElseThrow().getId();
        assertEquals(2, shares.countByLinkId(linkId));

        // one link rule
        expect("POST", "/api/partner/invite", a, null, 409);
        expect("POST", "/api/partner/invite", b, null, 409);

        expect("DELETE", "/api/partner", b, null, 204);
        assertFalse(okCall("GET", "/api/partner", a, null, 200).get("linked").asBoolean());
        assertFalse(okCall("GET", "/api/partner", b, null, 200).get("linked").asBoolean());
        assertEquals(0, shares.countByLinkId(linkId));
        assertTrue(links.findByUser(a.id()).isEmpty());
        expect("DELETE", "/api/partner", a, null, 404);
    }

    @Test
    void partnerNameFallsBackToProfileName() throws Exception {
        U[] p = linkedPair();
        expect("PATCH", "/api/me/profile", p[0], Map.of("name", "Ally"), 200);
        assertEquals("Ally", okCall("GET", "/api/partner", p[1], null, 200).get("partner").get("name").asText());
    }

    @Test
    void acceptErrorCodes() throws Exception {
        U a = register("Alice");
        U b = register("Bob");
        U c = register("Cleo");
        String code = okCall("POST", "/api/partner/invite", a, null, 200).get("code").asText();

        expect("POST", "/api/partner/accept", a, Map.of("code", code), 400);   // own code
        expect("POST", "/api/partner/accept", b, Map.of("code", "ZZZZZZZZ"), 400);
        expect("POST", "/api/partner/accept", b, Map.of("code", "short"), 400);
        expect("POST", "/api/partner/accept", b, new HashMap<>(), 400);
        expect("POST", "/api/partner/accept", b, Map.of("code", 12345678), 400);
        expect("POST", "/api/partner/accept", null, Map.of("code", code), 401);
        expect("POST", "/api/partner/invite", null, null, 401);

        // expired
        PartnerInvite inv = invites.findByOwnerId(a.id()).orElseThrow();
        inv.setExpiresAt(Instant.now().minusSeconds(5));
        invites.save(inv);
        expect("POST", "/api/partner/accept", b, Map.of("code", code), 400);
        assertFalse(okCall("GET", "/api/partner", a, null, 200).has("invite"));

        // the inviter is already linked (race): 409
        String code2 = okCall("POST", "/api/partner/invite", a, null, 200).get("code").asText();
        PartnerLink l = new PartnerLink();
        l.setUserA(a.id());
        l.setUserB(UUID.randomUUID());
        links.save(l);
        expect("POST", "/api/partner/accept", c, Map.of("code", code2), 409);
        links.delete(l);

        // the accepting user is already linked: 409
        U[] pair = linkedPair();
        String code3 = okCall("POST", "/api/partner/invite", c, null, 200).get("code").asText();
        expect("POST", "/api/partner/accept", pair[0], Map.of("code", code3), 409);

        // links endpoints need a link
        expect("GET", "/api/partner/messages", b, null, 404);
        expect("PUT", "/api/partner/share", b, share(true, false, false, false, false, false), 404);
        expect("GET", "/api/partner/view?from=2026-03-01&to=2026-03-07", b, null, 404);
    }

    @Test
    void tenFailedAcceptsThenTooManyRequests() throws Exception {
        U a = register("Alice");
        U f = register("Fay");
        String code = okCall("POST", "/api/partner/invite", a, null, 200).get("code").asText();
        for (int i = 0; i < 10; i++) expect("POST", "/api/partner/accept", f, Map.of("code", "ZZZZZZZ" + i), 400);
        expect("POST", "/api/partner/accept", f, Map.of("code", code), 429);
        // other users are not affected
        U g = register("Gus");
        okCall("POST", "/api/partner/accept", g, Map.of("code", code), 200);
    }

    // ---- sharing ----

    @Test
    void shareUpdatesValidationAndMaleForcesCycleOff() throws Exception {
        U[] p = linkedPair();
        JsonNode s = okCall("PUT", "/api/partner/share", p[0], share(true, true, true, true, false, true), 200);
        assertTrue(s.get("moodNotes").asBoolean());
        assertTrue(s.get("cycle").asBoolean());
        assertFalse(s.get("steps").asBoolean());
        JsonNode st = okCall("GET", "/api/partner", p[1], null, 200);
        assertTrue(st.get("theirShare").get("water").asBoolean());
        assertTrue(st.get("theirShare").get("tasks").asBoolean());
        assertFalse(st.get("myShare").get("water").asBoolean());

        expect("PUT", "/api/partner/share", p[0], share(false, true, false, false, false, false), 400);
        Map<String, Object> bad = share(true, false, false, false, false, false);
        bad.put("water", "yes");
        expect("PUT", "/api/partner/share", p[0], bad, 400);
        bad.remove("water");
        expect("PUT", "/api/partner/share", p[0], bad, 400);

        // mood off clears notes in the stored share, a male profile forces cycle off
        expect("PATCH", "/api/me/profile", p[1], Map.of("sex", "male"), 200);
        JsonNode m = okCall("PUT", "/api/partner/share", p[1], share(true, false, true, false, false, false), 200);
        assertFalse(m.get("cycle").asBoolean());
        assertFalse(okCall("GET", "/api/partner", p[0], null, 200).get("theirShare").get("cycle").asBoolean());
    }

    // ---- view ----

    @Test
    void viewReturnsOnlySharedCategoriesAndNoPrivateFields() throws Exception {
        U[] p = linkedPair();
        U a = p[0], b = p[1];
        expect("PATCH", "/api/me/profile", a, Map.of("waterGoalMl", 2500, "activityGoals",
                Map.of("stepsPerDay", 9000, "activeMinPerWeek", 150, "workoutsPerWeek", 3), "cycleLength", 30, "periodLength", 5), 200);
        rec(a, "mood_log", "2026-03-03", Map.of("mood", "happy", "time", "09:30", "intensity", 4, "tags", List.of("grateful"), "note", "SECRET-MOOD-NOTE"));
        rec(a, "period", "2026-03-02", Map.of("start", "2026-03-02", "end", "2026-03-06", "notes", "x"));
        rec(a, "cycle_log", "2026-03-03", Map.of("flow", "light", "symptoms", List.of("cramps"), "notes", "SECRET-CYCLE-NOTE", "mood", "sad"));
        rec(a, "water", "2026-03-03", Map.of("ml", 500));
        rec(a, "water", "2026-03-03", Map.of("ml", 250));
        rec(a, "steps_log", "2026-03-03", Map.of("steps", 4000, "distanceKm", 3));
        rec(a, "task", "2026-03-04", Map.of("title", "Buy milk", "notes", "n"));
        rec(a, "health_note", "2026-03-03", Map.of("hub", "liver", "title", "SECRET-HEALTH", "body", "private"));
        rec(a, "note", null, Map.of("kind", "text", "title", "SECRET-NOTE", "body", "b"));

        String url = "/api/partner/view?from=2026-03-01&to=2026-03-07";
        // default share: mood only, no note
        JsonNode v = okCall("GET", url, b, null, 200);
        assertEquals(Set.of("mood"), keys(v));
        assertEquals(1, v.get("mood").size());
        JsonNode e = v.get("mood").get(0);
        assertEquals(Set.of("date", "time", "mood", "score"), keys(e));
        assertEquals("2026-03-03", e.get("date").asText());
        assertEquals("09:30", e.get("time").asText());
        assertEquals("happy", e.get("mood").asText());
        assertEquals(5, e.get("score").asInt());
        assertFalse(v.toString().contains("SECRET"));

        // everything on
        okCall("PUT", "/api/partner/share", a, share(true, true, true, true, true, true), 200);
        v = okCall("GET", url, b, null, 200);
        assertEquals(Set.of("mood", "cycle", "water", "steps", "tasks"), keys(v));
        assertEquals("SECRET-MOOD-NOTE", v.get("mood").get(0).get("note").asText());
        assertEquals(Set.of("date", "time", "mood", "score", "note"), keys(v.get("mood").get(0)));

        JsonNode cycle = v.get("cycle");
        assertEquals(Set.of("lastPeriodStart", "cycleLength", "periodLength", "periods", "logs"), keys(cycle));
        assertEquals("2026-03-02", cycle.get("lastPeriodStart").asText());
        assertEquals(30, cycle.get("cycleLength").asInt());
        assertEquals(5, cycle.get("periodLength").asInt());
        assertEquals(Set.of("start", "end"), keys(cycle.get("periods").get(0)));
        assertEquals("2026-03-06", cycle.get("periods").get(0).get("end").asText());
        assertEquals(Set.of("date", "flow"), keys(cycle.get("logs").get(0)));
        assertEquals("light", cycle.get("logs").get(0).get("flow").asText());

        JsonNode water = v.get("water");
        assertEquals(Set.of("goalMl", "days"), keys(water));
        assertEquals(2500, water.get("goalMl").asInt());
        assertEquals(750, water.get("days").get(0).get("ml").asInt());
        assertEquals(Set.of("date", "ml"), keys(water.get("days").get(0)));

        JsonNode steps = v.get("steps");
        assertEquals(9000, steps.get("goal").asInt());
        assertEquals(4000, steps.get("days").get(0).get("steps").asInt());
        assertEquals(Set.of("date", "steps"), keys(steps.get("days").get(0)));

        JsonNode tasks = v.get("tasks");
        assertEquals(1, tasks.size());
        assertEquals("Buy milk", tasks.get(0).get("data").get("title").asText());
        assertNotNull(tasks.get(0).get("id"));

        String all = v.toString();
        for (String secret : List.of("SECRET-CYCLE-NOTE", "SECRET-HEALTH", "SECRET-NOTE", "cramps", "grateful", "intensity", "distanceKm")) {
            assertFalse(all.contains(secret), secret);
        }

        // the reverse direction shares nothing but its default mood and has no records
        JsonNode back = okCall("GET", url, a, null, 200);
        assertEquals(Set.of("mood"), keys(back));
        assertEquals(0, back.get("mood").size());

        // goals fall back to defaults
        U[] q = linkedPair();
        okCall("PUT", "/api/partner/share", q[0], share(false, false, false, true, true, false), 200);
        JsonNode d = okCall("GET", url, q[1], null, 200);
        assertEquals(Set.of("water", "steps"), keys(d));
        assertEquals(2200, d.get("water").get("goalMl").asInt());
        assertEquals(7000, d.get("steps").get("goal").asInt());
        okCall("PUT", "/api/partner/share", q[0], share(false, false, false, false, false, false), 200);
        assertEquals(0, keys(okCall("GET", url, q[1], null, 200)).size());
    }

    @Test
    void viewHidesCycleOfMalePartnerAndCapsRangeAt31Days() throws Exception {
        U[] p = linkedPair();
        okCall("PUT", "/api/partner/share", p[0], share(true, false, true, false, false, false), 200);
        expect("PATCH", "/api/me/profile", p[0], Map.of("sex", "male"), 200);
        assertEquals(Set.of("mood"), keys(okCall("GET", "/api/partner/view?from=2026-03-01&to=2026-03-07", p[1], null, 200)));

        expect("GET", "/api/partner/view?from=2026-03-01&to=2026-03-31", p[1], null, 200);
        expect("GET", "/api/partner/view?from=2026-03-01&to=2026-04-01", p[1], null, 400);
        expect("GET", "/api/partner/view?from=2026-03-07&to=2026-03-01", p[1], null, 400);
        expect("GET", "/api/partner/view?from=2026-03-07", p[1], null, 400);
        expect("GET", "/api/partner/view?from=nope&to=2026-03-01", p[1], null, 400);
        expect("GET", "/api/partner/view?from=2026-03-01&to=2026-03-07", null, null, 401);
    }

    // ---- partner tasks ----

    @Test
    void partnerTasksNeedSharingAndStayScoped() throws Exception {
        U[] p = linkedPair();
        U a = p[0], b = p[1];
        Map<String, Object> task = Map.of("date", "2026-03-04", "data", Map.of("title", "Call mum"));
        expect("POST", "/api/partner/tasks", b, task, 403);
        expect("PATCH", "/api/partner/tasks/" + UUID.randomUUID(), b, Map.of("data", Map.of("done", true)), 403);
        expect("DELETE", "/api/partner/tasks/" + UUID.randomUUID(), b, null, 403);

        okCall("PUT", "/api/partner/share", a, share(true, false, false, false, false, true), 200);
        Map<String, Object> forged = Map.of("date", "2026-03-04", "data", Map.of("title", "Call mum", "addedBy", "partner", "priority", "high"));
        JsonNode created = okCall("POST", "/api/partner/tasks", b, forged, 201);
        String id = created.get("id").asText();
        assertEquals("partner", created.get("data").get("addedBy").asText());
        assertEquals("high", created.get("data").get("priority").asText());
        assertEquals("2026-03-04", created.get("date").asText());

        // a client can not choose another addedBy (the server sets it) and invalid tasks are rejected
        assertEquals("partner", okCall("POST", "/api/partner/tasks", b, Map.of("data", Map.of("title", "x")), 201).get("data").get("addedBy").asText());
        expect("POST", "/api/partner/tasks", b, Map.of("data", Map.of("notes", "no title")), 400);
        expect("POST", "/api/partner/tasks", b, Map.of("data", Map.of("title", "t", "priority", "urgent")), 400);
        expect("POST", "/api/partner/tasks", b, Map.of("data", Map.of("title", "t", "repeat", "daily")), 400);

        // owner sees it in their own records
        JsonNode mine = okCall("GET", "/api/records/task", a, null, 200);
        assertTrue(StreamSupport(mine).anyMatch(n -> n.get("id").asText().equals(id)));

        JsonNode patched = okCall("PATCH", "/api/partner/tasks/" + id, b, Map.of("data", Map.of("done", true, "priority", "low")), 200);
        assertTrue(patched.get("data").get("done").asBoolean());
        assertEquals("low", patched.get("data").get("priority").asText());
        assertEquals("Call mum", patched.get("data").get("title").asText());
        assertEquals("partner", patched.get("data").get("addedBy").asText());
        Map<String, Object> clear = new HashMap<>();
        clear.put("priority", null);
        JsonNode cleared = okCall("PATCH", "/api/partner/tasks/" + id, b, Map.of("date", "2026-03-05", "data", clear), 200);
        assertFalse(cleared.get("data").has("priority"));
        assertEquals("2026-03-05", cleared.get("date").asText());
        expect("PATCH", "/api/partner/tasks/" + id, b, Map.of("data", Map.of("priority", "urgent")), 400);
        expect("PATCH", "/api/partner/tasks/" + id, b, Map.of("date", "bad"), 400);

        // the owner's own tasks and other users' tasks are not reachable (404)
        String ownTask = json.readTree(call("POST", "/api/records/task", a, Map.of("data", Map.of("title", "Mine"))).getResponse()
                .getContentAsString()).get("id").asText();
        expect("PATCH", "/api/partner/tasks/" + ownTask, b, Map.of("data", Map.of("done", true)), 404);
        expect("DELETE", "/api/partner/tasks/" + ownTask, b, null, 404);
        String bTask = json.readTree(call("POST", "/api/records/task", b, Map.of("data", Map.of("title", "Bobs"))).getResponse()
                .getContentAsString()).get("id").asText();
        expect("PATCH", "/api/partner/tasks/" + bTask, b, Map.of("data", Map.of("done", true)), 404);
        expect("DELETE", "/api/partner/tasks/" + UUID.randomUUID(), b, null, 404);
        // not linked
        U stranger = register("Stan");
        expect("POST", "/api/partner/tasks", stranger, task, 404);

        expect("DELETE", "/api/partner/tasks/" + id, b, null, 204);
        expect("DELETE", "/api/partner/tasks/" + id, b, null, 404);

        // turning the share off blocks changes again
        okCall("PUT", "/api/partner/share", a, share(true, false, false, false, false, false), 200);
        expect("POST", "/api/partner/tasks", b, task, 403);
    }

    @Test
    void taskRecordsAcceptOnlyThePartnerValueForAddedBy() throws Exception {
        U a = register("Alice");
        expect("POST", "/api/records/task", a, Map.of("data", Map.of("title", "t", "addedBy", "partner")), 200);
        expect("POST", "/api/records/task", a, Map.of("data", Map.of("title", "t", "addedBy", "nobody")), 400);
        expect("POST", "/api/records/task", a, Map.of("data", Map.of("title", "t", "addedBy", 3)), 400);
    }

    private static java.util.stream.Stream<JsonNode> StreamSupport(JsonNode array) {
        List<JsonNode> l = new ArrayList<>();
        array.forEach(l::add);
        return l.stream();
    }

    // ---- messages ----

    @Test
    void messagesSendListReadAndUnread() throws Exception {
        U[] p = linkedPair();
        U a = p[0], b = p[1];
        JsonNode m1 = okCall("POST", "/api/partner/messages", b, Map.of("text", "  Hi there  "), 201);
        assertEquals("Hi there", m1.get("text").asText());
        assertTrue(m1.get("mine").asBoolean());
        assertTrue(m1.get("readAt").isNull());
        assertEquals(Set.of("id", "mine", "text", "createdAt", "readAt", "kind", "attachmentId", "contentType", "durationSec"), keys(m1));
        Thread.sleep(5);
        JsonNode m2 = okCall("POST", "/api/partner/messages", b, Map.of("text", "x".repeat(1000)), 201);

        JsonNode list = okCall("GET", "/api/partner/messages", a, null, 200);
        assertEquals(2, list.size());
        assertEquals("Hi there", list.get(0).get("text").asText());
        assertFalse(list.get(0).get("mine").asBoolean());
        assertEquals(2, okCall("GET", "/api/partner", a, null, 200).get("unread").asInt());
        assertEquals(0, okCall("GET", "/api/partner", b, null, 200).get("unread").asInt());

        JsonNode after = okCall("GET", "/api/partner/messages?after=" + list.get(0).get("createdAt").asText(), a, null, 200);
        assertEquals(1, after.size());
        assertEquals(m2.get("id").asText(), after.get(0).get("id").asText());
        assertEquals(0, okCall("GET", "/api/partner/messages?after=" + m2.get("createdAt").asText(), a, null, 200).size());
        expect("GET", "/api/partner/messages?after=yesterday", a, null, 400);

        // reading marks only the other person's messages
        okCall("POST", "/api/partner/messages/read", b, null, 200);
        assertEquals(2, okCall("GET", "/api/partner", a, null, 200).get("unread").asInt());
        assertEquals(2, okCall("POST", "/api/partner/messages/read", a, null, 200).get("marked").asInt());
        assertEquals(0, okCall("GET", "/api/partner", a, null, 200).get("unread").asInt());
        assertFalse(okCall("GET", "/api/partner/messages", b, null, 200).get(0).get("readAt").isNull());
        assertEquals(0, okCall("POST", "/api/partner/messages/read", a, null, 200).get("marked").asInt());

        for (Object bad : new Object[]{"", "   ", "x".repeat(1001), 5, null}) {
            Map<String, Object> body = new HashMap<>();
            body.put("text", bad);
            expect("POST", "/api/partner/messages", b, body, 400);
        }
        expect("POST", "/api/partner/messages", register("Stan"), Map.of("text", "hi"), 404);
        expect("GET", "/api/partner/messages", null, null, 401);
    }

    @Test
    void latest100MessagesOldestFirst() throws Exception {
        U[] p = linkedPair();
        for (int i = 0; i < 103; i++) okCall("POST", "/api/partner/messages", p[1], Map.of("text", "m" + i), 201);
        JsonNode list = okCall("GET", "/api/partner/messages", p[0], null, 200);
        assertEquals(100, list.size());
        assertEquals("m3", list.get(0).get("text").asText());
        assertEquals("m102", list.get(99).get("text").asText());
    }

    @Test
    void messageRateLimitIs120PerHour() throws Exception {
        U[] p = linkedPair();
        for (int i = 0; i < 120; i++) okCall("POST", "/api/partner/messages", p[1], Map.of("text", "m"), 201);
        expect("POST", "/api/partner/messages", p[1], Map.of("text", "one too many"), 429);
        // the other person has their own allowance
        okCall("POST", "/api/partner/messages", p[0], Map.of("text", "still fine"), 201);
        assertEquals(121, messages.countByLinkId(links.findByUser(p[0].id()).orElseThrow().getId()));
    }

    // ---- cleanup ----

    @Test
    void unlinkRemovesSharesAndMessages() throws Exception {
        U[] p = linkedPair();
        UUID linkId = links.findByUser(p[0].id()).orElseThrow().getId();
        okCall("POST", "/api/partner/messages", p[0], Map.of("text", "bye"), 201);
        assertEquals(1, messages.countByLinkId(linkId));
        expect("DELETE", "/api/partner", p[1], null, 204);
        assertEquals(0, messages.countByLinkId(linkId));
        assertEquals(0, shares.countByLinkId(linkId));
        assertTrue(links.findById(linkId).isEmpty());
        // they can link again with someone else
        okCall("POST", "/api/partner/invite", p[0], null, 200);
    }

    @Test
    void deletingAnAccountRemovesInviteLinkSharesAndMessages() throws Exception {
        U[] p = linkedPair();
        UUID linkId = links.findByUser(p[0].id()).orElseThrow().getId();
        okCall("POST", "/api/partner/messages", p[1], Map.of("text", "hello"), 201);
        expect("DELETE", "/api/me", p[0], null, 204);
        assertEquals(0, messages.countByLinkId(linkId));
        assertEquals(0, shares.countByLinkId(linkId));
        assertTrue(links.findById(linkId).isEmpty());
        assertFalse(okCall("GET", "/api/partner", p[1], null, 200).get("linked").asBoolean());

        U c = register("Cleo");
        okCall("POST", "/api/partner/invite", c, null, 200);
        expect("DELETE", "/api/me", c, null, 204);
        assertTrue(invites.findByOwnerId(c.id()).isEmpty());
    }
}
