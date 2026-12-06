package com.bloomly.web;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Focused checks for the Phase 9 {@code planner_note} contract in {@link CompanionRules}. */
class CompanionPlannerRulesTest {
    private static final LocalDate MONDAY = LocalDate.parse("2026-03-09");

    @Test
    void handlesOnlyPhase9Types() {
        for (String t : List.of("conversation", "memory", "planner_note")) assertTrue(CompanionRules.handles(t), t);
        for (String t : List.of("note", "task", "habit", "wellness_log", "medicine", "plannernote")) assertFalse(CompanionRules.handles(t), t);
    }

    @Test
    void acceptsMinimalAndFullNoteTrimsKnownTextAndKeepsUnknownKeys() {
        assertDoesNotThrow(() -> check(MONDAY, new LinkedHashMap<>()));

        Map<String, Object> d = new LinkedHashMap<>();
        d.put("focus", "  rest  more\nthis week  ");
        List<Object> blocks = new ArrayList<>();
        blocks.add(block("2026-03-09", "  stretch  ", false));
        for (int i = 1; i < 29; i++) blocks.add(block("2026-03-1" + (i % 6), "b" + i, i % 2 == 0));
        Map<String, Object> last = block("2026-03-15", "t".repeat(200), true);
        last.put("color", "mint");
        blocks.add(last);
        d.put("blocks", blocks);
        d.put("theme", "calm");
        check(MONDAY, d);

        assertEquals("rest  more\nthis week", d.get("focus"));
        assertEquals("calm", d.get("theme"));
        @SuppressWarnings("unchecked") List<Map<String, Object>> out = (List<Map<String, Object>>) d.get("blocks");
        assertEquals(30, out.size());
        assertEquals("stretch", out.get(0).get("text"));
        assertEquals("mint", out.get(29).get("color"));

        Map<String, Object> maxFocus = new LinkedHashMap<>(Map.of("focus", "f".repeat(500)));
        assertDoesNotThrow(() -> check(MONDAY, maxFocus));
    }

    @Test
    void rejectsMissingOrNonMondayEnvelopeDate() {
        rejects(null, new LinkedHashMap<>(), "planner_note date");
        rejects(MONDAY.plusDays(1), new LinkedHashMap<>(), "planner_note date");
        rejects(MONDAY.minusDays(1), new LinkedHashMap<>(), "planner_note date");
    }

    @Test
    void rejectsTooLongOrNonTextFocus() {
        rejects(MONDAY, new LinkedHashMap<>(Map.of("focus", "f".repeat(501))), "focus");
        rejects(MONDAY, new LinkedHashMap<>(Map.of("focus", 7)), "focus");
    }

    @Test
    void rejectsThirtyOneBlocksOrNonListBlocks() {
        List<Object> blocks = new ArrayList<>();
        for (int i = 0; i < 31; i++) blocks.add(block("2026-03-10", "b" + i, false));
        rejects(MONDAY, withBlocks(blocks), "blocks");
        rejects(MONDAY, new LinkedHashMap<>(Map.of("blocks", "monday")), "blocks");
        rejects(MONDAY, withBlocks(List.of("x")), "blocks");
    }

    @Test
    void rejectsBlockDateOutsideTheWeekNamingBlocks() {
        for (String day : List.of("2026-03-08", "2026-03-16", "2025-03-10")) {
            ResponseStatusException e = rejects(MONDAY, withBlocks(List.of(block(day, "x", false))), "blocks");
            assertEquals("blocks date must be within the planner week", e.getReason());
        }
        rejects(MONDAY, withBlocks(List.of(block("2026-3-10", "x", false))), "blocks date");
        rejects(MONDAY, withBlocks(List.of(block("2026-02-30", "x", false))), "blocks date");
        Map<String, Object> noDate = block("2026-03-10", "x", false);
        noDate.remove("date");
        rejects(MONDAY, withBlocks(List.of(noDate)), "blocks date");
    }

    @Test
    void rejectsBlankOrTooLongBlockText() {
        rejects(MONDAY, withBlocks(List.of(block("2026-03-10", "   ", false))), "blocks text");
        rejects(MONDAY, withBlocks(List.of(block("2026-03-10", "t".repeat(201), false))), "blocks text");
        Map<String, Object> noText = block("2026-03-10", "x", false);
        noText.remove("text");
        rejects(MONDAY, withBlocks(List.of(noText)), "blocks text");
    }

    @Test
    void rejectsMissingOrNonBooleanDone() {
        Map<String, Object> wrong = block("2026-03-10", "x", false);
        wrong.put("done", "yes");
        rejects(MONDAY, withBlocks(List.of(wrong)), "blocks done");
        Map<String, Object> missing = block("2026-03-10", "x", false);
        missing.remove("done");
        rejects(MONDAY, withBlocks(List.of(missing)), "blocks done");
    }

    private static void check(LocalDate date, Map<String, Object> d) {
        CompanionRules.check("planner_note", date, d);
    }

    private static ResponseStatusException rejects(LocalDate date, Map<String, Object> d, String field) {
        ResponseStatusException e = assertThrows(ResponseStatusException.class, () -> check(date, d));
        assertEquals(HttpStatus.BAD_REQUEST, e.getStatusCode());
        assertTrue(e.getReason() != null && e.getReason().contains(field), () -> "expected '" + field + "' in: " + e.getReason());
        return e;
    }

    private static Map<String, Object> withBlocks(List<?> blocks) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("blocks", blocks);
        return d;
    }

    private static Map<String, Object> block(String date, String text, boolean done) {
        Map<String, Object> b = new LinkedHashMap<>();
        b.put("date", date);
        b.put("text", text);
        b.put("done", done);
        return b;
    }
}
