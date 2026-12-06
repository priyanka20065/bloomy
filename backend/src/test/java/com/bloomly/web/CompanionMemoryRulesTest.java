package com.bloomly.web;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
/** Focused checks for the Phase 9 {@code memory} contract in {@link CompanionRules}. */
class CompanionMemoryRulesTest {
    @Test
    void acceptsMinimalMemory() {
        assertDoesNotThrow(() -> check(memory("x")));
    }
    @Test
    void acceptsFullMemoryTrimsKnownTextOnlyAndKeepsUnknownKeys() {
        Map<String, Object> d = memory("  I like  green tea\nin the morning  ");
        d.put("category", "preference");
        List<String> tags = new ArrayList<>();
        for (int i = 0; i < 11; i++) tags.add("tag" + i);
        tags.add("  " + "t".repeat(30) + " ");
        d.put("tags", tags);
        d.put("pinned", true);
        d.put("useAsContext", true);
        d.put("color", "mint");
        check(d);
        assertEquals("I like  green tea\nin the morning", d.get("text"));
        assertEquals("preference", d.get("category"));
        @SuppressWarnings("unchecked") List<String> out = (List<String>) d.get("tags");
        assertEquals(12, out.size());
        assertEquals("t".repeat(30), out.get(11));
        assertEquals("mint", d.get("color"));
        Map<String, Object> max = memory("a".repeat(1000));
        check(max);
        assertEquals("a".repeat(1000), max.get("text"));
    }
    @Test
    void rejectsMissingBlankAndTooLongText() {
        Map<String, Object> missing = memory("x");
        missing.remove("text");
        rejects(missing, "text");
        rejects(memory("   \n "), "text");
        rejects(memory("a".repeat(1001)), "text");
        Map<String, Object> wrongType = memory("x");
        wrongType.put("text", 5);
        rejects(wrongType, "text");
    }
    @Test
    void rejectsUnknownCategory() {
        Map<String, Object> d = memory("x");
        d.put("category", "secret");
        rejects(d, "category");
        Map<String, Object> wrongType = memory("x");
        wrongType.put("category", 1);
        rejects(wrongType, "category");
    }
    @Test
    void rejectsThirteenTags() {
        List<String> tags = new ArrayList<>();
        for (int i = 0; i < 13; i++) tags.add("tag" + i);
        Map<String, Object> d = memory("x");
        d.put("tags", tags);
        rejects(d, "tags");
        Map<String, Object> notList = memory("x");
        notList.put("tags", "sleep");
        rejects(notList, "tags");
    }
    @Test
    void rejectsTagsRepeatedAfterTrimming() {
        Map<String, Object> d = memory("x");
        d.put("tags", List.of("sleep", "  sleep "));
        rejects(d, "tags");
    }
    @Test
    void rejectsBlankOrThirtyOneCharTag() {
        Map<String, Object> d = memory("x");
        d.put("tags", List.of("t".repeat(31)));
        rejects(d, "tags");
        Map<String, Object> blank = memory("x");
        blank.put("tags", List.of("  "));
        rejects(blank, "tags");
        Map<String, Object> wrongType = memory("x");
        wrongType.put("tags", List.of(3));
        rejects(wrongType, "tags");
    }
    @Test
    void rejectsMissingOrNonBooleanFlags() {
        for (String f : List.of("pinned", "archived", "useAsContext")) {
            Map<String, Object> wrong = memory("x");
            wrong.put(f, "yes");
            rejects(wrong, f);
            Map<String, Object> missing = memory("x");
            missing.remove(f);
            rejects(missing, f);
        }
    }
    private static void check(Map<String, Object> d) {
        CompanionRules.check("memory", null, d);
    }
    private static void rejects(Map<String, Object> d, String field) {
        ResponseStatusException e = assertThrows(ResponseStatusException.class, () -> check(d));
        assertEquals(HttpStatus.BAD_REQUEST, e.getStatusCode());
        assertTrue(e.getReason() != null && e.getReason().contains(field), () -> "expected '" + field + "' in: " + e.getReason());
    }
    private static Map<String, Object> memory(String text) {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("text", text);
        d.put("pinned", false);
        d.put("archived", false);
        d.put("useAsContext", false);
        return d;
    }
}
