package com.bloomly.web;

import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.PartnerLinkRepository;
import com.bloomly.domain.PartnerLockRepository;
import com.bloomly.domain.PartnerMessageRepository;
import com.bloomly.domain.PartnerShareRepository;
import com.bloomly.domain.PartnerUnlockRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** The Partner password, unlock tokens and the 423 gate on every other partner endpoint. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class PartnerLockTest {
    private static final String H = PartnerLockService.HEADER;
    private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 1, 2, 3, 4};

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired PartnerLockRepository locks;
    @Autowired PartnerUnlockRepository unlocks;
    @Autowired PartnerLinkRepository links;
    @Autowired PartnerShareRepository shares;
    @Autowired PartnerMessageRepository messages;
    @Autowired AttachmentRepository attachments;
    @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping mappings;

    private record U(String token, UUID id) {}

    private U register() throws Exception {
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "Lock", "email", "pl" + UUID.randomUUID() + "@example.com",
                        "password", "password123")))).andReturn();
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new U(n.get("token").asText(), UUID.fromString(n.get("user").get("id").asText()));
    }

    private MvcResult call(String method, String url, U u, String unlock, Object body) throws Exception {
        MockHttpServletRequestBuilder b = switch (method) {
            case "POST" -> post(url);
            case "PUT" -> put(url);
            case "PATCH" -> patch(url);
            case "DELETE" -> delete(url);
            default -> get(url);
        };
        if (u != null) b.header("Authorization", "Bearer " + u.token());
        if (unlock != null) b.header(H, unlock);
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b).andReturn();
    }

    private int status(String method, String url, U u, String unlock, Object body) throws Exception {
        return call(method, url, u, unlock, body).getResponse().getStatus();
    }

    private JsonNode body(MvcResult r) throws Exception {
        return json.readTree(r.getResponse().getContentAsString());
    }

    private String setPassword(U u, String pw) throws Exception {
        MvcResult r = call("POST", "/api/partner/lock", u, null, Map.of("password", pw));
        assertEquals(201, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        return body(r).get("token").asText();
    }

    // ---- set / state ----

    @Test
    void setValidatesLengthDiffersFromAccountPasswordAndOnlyWorksOnce() throws Exception {
        U u = register();
        assertFalse(body(call("GET", "/api/partner/lock", u, null, null)).get("hasPassword").asBoolean());
        assertEquals(401, status("GET", "/api/partner/lock", null, null, null));

        for (String bad : List.of("abc", "   abc   ", "x".repeat(65), "")) {
            MvcResult r = call("POST", "/api/partner/lock", u, null, Map.of("password", bad));
            assertEquals(400, r.getResponse().getStatus(), bad.length() + " chars");
            assertEquals("invalid_password", body(r).get("code").asText());
        }
        assertEquals(400, status("POST", "/api/partner/lock", u, null, Map.of("password", 12345)));
        MvcResult same = call("POST", "/api/partner/lock", u, null, Map.of("password", "password123"));
        assertEquals(400, same.getResponse().getStatus());
        assertEquals("same_as_account_password", body(same).get("code").asText());
        assertFalse(body(call("GET", "/api/partner/lock", u, null, null)).get("hasPassword").asBoolean());

        MvcResult ok = call("POST", "/api/partner/lock", u, null, Map.of("password", "  abcd  "));
        assertEquals(201, ok.getResponse().getStatus());
        assertFalse(body(ok).get("token").asText().isBlank());
        assertTrue(Instant.parse(body(ok).get("expiresAt").asText()).isAfter(Instant.now().plusSeconds(14 * 60)));
        assertTrue(body(call("GET", "/api/partner/lock", u, null, null)).get("hasPassword").asBoolean());

        MvcResult again = call("POST", "/api/partner/lock", u, null, Map.of("password", "another1"));
        assertEquals(409, again.getResponse().getStatus());
        // trimmed on set, so the trimmed value unlocks
        assertEquals(200, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "abcd")));
    }

    @Test
    void passwordAndTokenAreStoredHashedOnly() throws Exception {
        U u = register();
        String token = setPassword(u, "secret-pw");
        String stored = locks.findById(u.id()).orElseThrow().getPasswordHash();
        assertTrue(stored.startsWith("$2"), "bcrypt hash expected");
        assertFalse(stored.contains("secret-pw"));
        String tokenHash = jdbc.queryForObject("select token_hash from partner_unlock where user_id = ?", String.class, u.id());
        assertNotNull(tokenHash);
        assertNotEquals(token, tokenHash);
        assertEquals(PartnerLockService.hash(token), tokenHash);
    }

    // ---- unlock / rate limit ----

    @Test
    void unlockRightAndWrongAndNoPasswordYet() throws Exception {
        U u = register();
        assertEquals(409, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "whatever1")));
        setPassword(u, "partner-1");

        MvcResult wrong = call("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "nope-nope"));
        assertEquals(401, wrong.getResponse().getStatus());
        assertEquals("wrong_partner_password", body(wrong).get("code").asText());
        assertEquals(401, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", 5)));
        assertEquals(401, status("POST", "/api/partner/lock/unlock", u, null, new java.util.HashMap<>()));

        MvcResult ok = call("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1"));
        assertEquals(200, ok.getResponse().getStatus());
        String token = body(ok).get("token").asText();
        long secs = Instant.parse(body(ok).get("expiresAt").asText()).getEpochSecond() - Instant.now().getEpochSecond();
        assertTrue(secs > 14 * 60 && secs <= 15 * 60, "ttl " + secs);
        assertEquals(200, status("GET", "/api/partner", u, token, null));
    }

    @Test
    void fiveWrongAttemptsBlockEvenTheRightPasswordWith429() throws Exception {
        U u = register();
        setPassword(u, "partner-1");
        for (int i = 0; i < 5; i++) {
            assertEquals(401, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "wrong-" + i)));
        }
        MvcResult blocked = call("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1"));
        assertEquals(429, blocked.getResponse().getStatus());
        assertEquals("too_many_attempts", body(blocked).get("code").asText());
        // the reset (account password) shares the same limit
        assertEquals(429, status("POST", "/api/partner/lock/reset", u, null, Map.of("accountPassword", "password123", "next", "fresh-pw")));
        // another user is not affected
        U other = register();
        setPassword(other, "partner-1");
        assertEquals(200, status("POST", "/api/partner/lock/unlock", other, null, Map.of("password", "partner-1")));
    }

    @Test
    void aSuccessfulUnlockClearsEarlierFailures() throws Exception {
        U u = register();
        setPassword(u, "partner-1");
        for (int i = 0; i < 4; i++) assertEquals(401, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "bad-" + i)));
        assertEquals(200, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1")));
        for (int i = 0; i < 4; i++) assertEquals(401, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "bad-" + i)));
        assertEquals(200, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1")));
    }

    // ---- token rules ----

    @Test
    void tokenMustBePresentLiveAndOwnedByTheCaller() throws Exception {
        U a = register();
        U b = register();
        String ta = setPassword(a, "partner-a");
        String tb = setPassword(b, "partner-b");
        assertEquals(200, status("GET", "/api/partner", a, ta, null));

        MvcResult none = call("GET", "/api/partner", a, null, null);
        assertEquals(423, none.getResponse().getStatus());
        assertEquals("partner_locked", body(none).get("code").asText());
        assertEquals(423, status("GET", "/api/partner", a, "", null));
        assertEquals(423, status("GET", "/api/partner", a, "not-a-token", null));
        assertEquals(423, status("GET", "/api/partner", a, tb, null), "another user's token");
        assertEquals(423, status("GET", "/api/partner", b, ta, null), "another user's token");
        assertEquals(401, status("GET", "/api/partner", null, ta, null), "no session still 401");

        jdbc.update("update partner_unlock set expires_at = ? where user_id = ?", java.sql.Timestamp.from(Instant.now().minusSeconds(1)), a.id());
        assertEquals(423, status("GET", "/api/partner", a, ta, null), "expired");
        assertEquals(200, status("GET", "/api/partner", b, tb, null));
    }

    @Test
    void lockNowInvalidatesEveryTokenOfTheCaller() throws Exception {
        U u = register();
        String t1 = setPassword(u, "partner-1");
        String t2 = body(call("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1"))).get("token").asText();
        assertEquals(200, status("GET", "/api/partner", u, t1, null));
        assertEquals(200, status("GET", "/api/partner", u, t2, null));
        assertEquals(204, status("POST", "/api/partner/lock/lock", u, null, null));
        assertEquals(423, status("GET", "/api/partner", u, t1, null));
        assertEquals(423, status("GET", "/api/partner", u, t2, null));
        assertEquals(0, jdbc.queryForObject("select count(*) from partner_unlock where user_id = ?", Integer.class, u.id()));
        // the password stays set
        assertEquals(200, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1")));
    }

    // ---- change ----

    @Test
    void changeNeedsTokenAndCurrentPasswordAndReplacesTokens() throws Exception {
        U u = register();
        String t = setPassword(u, "partner-1");
        Map<String, Object> req = Map.of("current", "partner-1", "next", "partner-2");
        assertEquals(423, status("POST", "/api/partner/lock/change", u, null, req));
        assertEquals(401, status("POST", "/api/partner/lock/change", u, t, Map.of("current", "wrong-one", "next", "partner-2")));
        assertEquals(400, status("POST", "/api/partner/lock/change", u, t, Map.of("current", "partner-1", "next", "abc")));
        assertEquals(400, status("POST", "/api/partner/lock/change", u, t, Map.of("current", "partner-1", "next", "password123")));

        MvcResult ok = call("POST", "/api/partner/lock/change", u, t, req);
        assertEquals(200, ok.getResponse().getStatus(), ok.getResponse().getContentAsString());
        String fresh = body(ok).get("token").asText();
        assertEquals(423, status("GET", "/api/partner", u, t, null), "old token replaced");
        assertEquals(200, status("GET", "/api/partner", u, fresh, null));
        assertEquals(401, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1")));
        assertEquals(200, status("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-2")));
    }

    // ---- reset ----

    @Test
    void resetDeletesMessagesAndFilesButKeepsLinkAndShares() throws Exception {
        U a = register();
        U b = register();
        String ta = setPassword(a, "partner-a");
        String tb = setPassword(b, "partner-b");
        String code = body(call("POST", "/api/partner/invite", a, ta, null)).get("code").asText();
        assertEquals(200, status("POST", "/api/partner/accept", b, tb, Map.of("code", code)));
        assertEquals(200, status("PUT", "/api/partner/share", a, ta,
                Map.of("mood", true, "moodNotes", false, "cycle", false, "water", true, "steps", false, "tasks", false)));

        MvcResult up = mvc.perform(multipart("/api/files").file(new MockMultipartFile("file", "f", "image/jpeg", JPEG))
                .param("purpose", "partner").header("Authorization", "Bearer " + a.token())).andReturn();
        assertEquals(201, up.getResponse().getStatus());
        String photo = body(up).get("id").asText();
        assertEquals(201, status("POST", "/api/partner/messages", a, ta, Map.of("text", "hello")));
        assertEquals(201, status("POST", "/api/partner/messages", a, ta, Map.of("attachmentId", photo)));
        assertEquals(201, status("POST", "/api/partner/messages", b, tb, Map.of("text", "hi back")));
        UUID linkId = links.findByUser(a.id()).orElseThrow().getId();
        assertEquals(3, messages.findTop100ByLinkIdOrderByCreatedAtDesc(linkId).size());
        assertTrue(attachments.findById(UUID.fromString(photo)).isPresent());

        // wrong account password -> 401, nothing deleted
        MvcResult bad = call("POST", "/api/partner/lock/reset", a, null, Map.of("accountPassword", "nope-nope", "next", "partner-new"));
        assertEquals(401, bad.getResponse().getStatus());
        assertEquals("wrong_account_password", body(bad).get("code").asText());
        assertEquals(3, messages.findTop100ByLinkIdOrderByCreatedAtDesc(linkId).size());
        // the new password must differ from the account password and have a valid length
        assertEquals(400, status("POST", "/api/partner/lock/reset", a, null, Map.of("accountPassword", "password123", "next", "password123")));
        assertEquals(400, status("POST", "/api/partner/lock/reset", a, null, Map.of("accountPassword", "password123", "next", "abc")));
        assertEquals(3, messages.findTop100ByLinkIdOrderByCreatedAtDesc(linkId).size());

        // reset works without any unlock token (the user forgot the password)
        MvcResult ok = call("POST", "/api/partner/lock/reset", a, null, Map.of("accountPassword", "password123", "next", "partner-new"));
        assertEquals(200, ok.getResponse().getStatus(), ok.getResponse().getContentAsString());
        String fresh = body(ok).get("token").asText();
        assertEquals(0, messages.findTop100ByLinkIdOrderByCreatedAtDesc(linkId).size());
        assertTrue(attachments.findById(UUID.fromString(photo)).isEmpty(), "message file removed");
        assertTrue(links.findByUser(a.id()).isPresent());
        assertEquals(2, shares.countByLinkId(linkId));
        JsonNode state = body(call("GET", "/api/partner", a, fresh, null));
        assertTrue(state.get("linked").asBoolean());
        assertTrue(state.get("myShare").get("mood").asBoolean());
        assertTrue(state.get("myShare").get("water").asBoolean());
        assertEquals(0, body(call("GET", "/api/partner/messages", b, tb, null)).size(), "partner sees an empty history too");
        assertEquals(423, status("GET", "/api/partner", a, ta, null), "old token replaced");
        assertEquals(401, status("POST", "/api/partner/lock/unlock", a, null, Map.of("password", "partner-a")));
        assertEquals(200, status("POST", "/api/partner/lock/unlock", a, null, Map.of("password", "partner-new")));
    }

    @Test
    void resetWithoutALinkJustSetsThePassword() throws Exception {
        U u = register();
        MvcResult ok = call("POST", "/api/partner/lock/reset", u, null, Map.of("accountPassword", "password123", "next", "brand-new"));
        assertEquals(200, ok.getResponse().getStatus());
        assertEquals(200, status("GET", "/api/partner", u, body(ok).get("token").asText(), null));
        assertTrue(body(call("GET", "/api/partner/lock", u, null, null)).get("hasPassword").asBoolean());
    }

    // ---- account deletion ----

    @Test
    void accountDeletionRemovesLockAndTokens() throws Exception {
        U u = register();
        setPassword(u, "partner-1");
        assertEquals(1, jdbc.queryForObject("select count(*) from partner_lock where user_id = ?", Integer.class, u.id()));
        assertEquals(1, jdbc.queryForObject("select count(*) from partner_unlock where user_id = ?", Integer.class, u.id()));
        assertEquals(204, status("DELETE", "/api/me", u, null, null));
        assertEquals(0, jdbc.queryForObject("select count(*) from partner_lock where user_id = ?", Integer.class, u.id()));
        assertEquals(0, jdbc.queryForObject("select count(*) from partner_unlock where user_id = ?", Integer.class, u.id()));
    }

    // ---- enforcement is in one place ----

    @Test
    void everyPartnerEndpointExceptTheLockOnesAnswers423WithoutAToken() throws Exception {
        U u = register();
        setPassword(u, "partner-1");
        List<String> checked = new ArrayList<>();
        for (Map.Entry<RequestMappingInfo, HandlerMethod> e : mappings.getHandlerMethods().entrySet()) {
            RequestMappingInfo info = e.getKey();
            if (info.getPathPatternsCondition() == null) continue;
            for (String pattern : info.getPathPatternsCondition().getPatternValues()) {
                if (!(pattern.equals("/api/partner") || pattern.startsWith("/api/partner/"))) continue;
                String url = pattern.replaceAll("\\{[^}/]+}", UUID.randomUUID().toString());
                List<String> methods = info.getMethodsCondition().getMethods().stream().map(Enum::name).toList();
                if (methods.isEmpty()) methods = List.of("GET");
                for (String m : methods) {
                    boolean lockEndpoint = pattern.equals("/api/partner/lock") || pattern.startsWith("/api/partner/lock/");
                    MvcResult r = call(m, url, u, null, null);
                    if (lockEndpoint) {
                        assertNotEquals(423, r.getResponse().getStatus(), m + " " + pattern);
                    } else {
                        assertEquals(423, r.getResponse().getStatus(), m + " " + pattern);
                        assertEquals("partner_locked", body(r).get("code").asText(), m + " " + pattern);
                        // a live token lets the request through the gate (whatever the handler then answers)
                        assertNotEquals(423, call(m, url, u, body(call("POST", "/api/partner/lock/unlock", u, null, Map.of("password", "partner-1"))).get("token").asText(), null).getResponse().getStatus(), m + " " + pattern + " with token");
                        checked.add(m + " " + pattern);
                    }
                }
            }
        }
        // sanity: the controller's endpoints were really found
        for (String expected : List.of("GET /api/partner", "POST /api/partner/invite", "POST /api/partner/accept",
                "DELETE /api/partner", "PUT /api/partner/share", "GET /api/partner/view", "POST /api/partner/tasks",
                "PATCH /api/partner/tasks/{id}", "DELETE /api/partner/tasks/{id}", "GET /api/partner/messages",
                "POST /api/partner/messages", "POST /api/partner/messages/read", "GET /api/partner/files/{id}",
                "PUT /api/partner/theme")) {
            assertTrue(checked.contains(expected), "mapping not iterated: " + expected + " in " + checked);
        }
    }

    // ---- CORS ----

    @Test
    void corsPreflightAllowsTheUnlockHeader() throws Exception {
        mvc.perform(options("/api/partner/messages").header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "GET")
                        .header("Access-Control-Request-Headers", "authorization,x-partner-unlock"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                        .string("Access-Control-Allow-Origin", "http://localhost:5173"))
                .andExpect(result -> {
                    String allowed = result.getResponse().getHeader("Access-Control-Allow-Headers");
                    assertNotNull(allowed);
                    assertTrue(allowed.toLowerCase().contains("x-partner-unlock"), allowed);
                });
    }
}
