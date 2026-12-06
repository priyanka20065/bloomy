package com.bloomly.web;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Focused checks for the Phase 9 {@code conversation} contract in {@link CompanionRules}. */
class CompanionConversationRulesTest {
    private static final String AT = "2026-03-12T09:30:00Z";

    @Test
    void acceptsMinimalConversation() {
        Map<String, Object> d = conversation(List.of(message("user", "hi")));
        assertDoesNotThrow(() -> check(d));
    }

    @Test
    void acceptsFullConversationTrimsKnownTextAndKeepsUnknownKeys() {
        List<Map<String, Object>> msgs = new ArrayList<>();
        for (int i = 0; i < 40; i++) msgs.add(message(i % 2 == 0 ? "user" : "assistant", "m" + i));
        msgs.set(0, message("user", "  hello   there \n"));
        msgs.set(1, message("assistant", "a".repeat(4000)));
        msgs.get(0).put("reaction", "heart");
        Map<String, Object> d = conversation(msgs);
        d.put("title", "  " + "t".repeat(120) + "  ");
        d.put("archived", true);
        d.put("pinnedHint", "kept");

        check(d);

        assertEquals("t".repeat(120), d.get("title"));
        @SuppressWarnings("unchecked") List<Map<String, Object>> out = (List<Map<String, Object>>) d.get("messages");
        assertEquals(40, out.size());
        assertEquals("hello   there", out.get(0).get("text"));
        assertEquals("heart", out.get(0).get("reaction"));
        assertEquals("kept", d.get("pinnedHint"));
    }

    @Test
    void rejectsZeroAndFortyOneMessages() {
        rejects(conversation(List.of()), "messages");
        List<Map<String, Object>> msgs = new ArrayList<>();
        for (int i = 0; i < 41; i++) msgs.add(message("user", "m" + i));
        rejects(conversation(msgs), "messages");
        Map<String, Object> missing = conversation(List.of());
        missing.remove("messages");
        rejects(missing, "messages");
    }

    @Test
    void rejectsBadRole() {
        rejects(conversation(List.of(message("system", "hi"))), "role");
    }

    @Test
    void rejectsBlankAndOverlongText() {
        rejects(conversation(List.of(message("user", "   "))), "text");
        rejects(conversation(List.of(message("user", "x".repeat(4001)))), "text");
    }

    @Test
    void rejectsNonUuidAndDuplicateMid() {
        Map<String, Object> bad = message("user", "hi");
        bad.put("mid", "not-a-uuid");
        rejects(conversation(List.of(bad)), "mid");

        Map<String, Object> a = message("user", "one");
        Map<String, Object> b = message("assistant", "two");
        b.put("mid", a.get("mid"));
        ResponseStatusException e = rejects(conversation(List.of(a, b)), "mid");
        assertEquals("messages mid must be unique", e.getReason());
    }

    @Test
    void rejectsBadAt() {
        Map<String, Object> m = message("user", "hi");
        m.put("at", "2026-03-12");
        rejects(conversation(List.of(m)), "at");
    }

    @Test
    void rejectsLongTitleAndNonBooleanArchived() {
        Map<String, Object> d = conversation(List.of(message("user", "hi")));
        d.put("title", "t".repeat(121));
        rejects(d, "title");

        Map<String, Object> e = conversation(List.of(message("user", "hi")));
        e.put("archived", "false");
        rejects(e, "archived");
    }

    private static void check(Map<String, Object> d) {
        CompanionRules.check("conversation", null, d);
    }

    private static ResponseStatusException rejects(Map<String, Object> d, String field) {
        ResponseStatusException e = assertThrows(ResponseStatusException.class, () -> check(d));
        assertEquals(HttpStatus.BAD_REQUEST, e.getStatusCode());
        assertTrue(e.getReason() != null && e.getReason().contains(field), () -> "expected '" + field + "' in: " + e.getReason());
        return e;
    }

    private static Map<String, Object> conversation(List<Map<String, Object>> messages) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("messages", new ArrayList<>(messages));
        d.put("archived", false);
        return d;
    }

    private static Map<String, Object> message(String role, String text) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("role", role);
        m.put("text", text);
        m.put("mid", UUID.randomUUID().toString());
        m.put("at", AT);
        return m;
    }
}
