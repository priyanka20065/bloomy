package com.bloomly.web;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.bloomly.web.RecordRules.bad;

/**
 * Phase 9 record types: conversation, memory and planner_note.
 * Same style as {@link RecordRules} and {@link LifeRules}: unknown keys in data are kept, a 400 names the
 * failing field, and known text fields are length-checked after trimming and stored trimmed.
 */
final class CompanionRules {
    private CompanionRules() {}

    static final int MAX_MESSAGES = 40, MAX_MESSAGE_TEXT = 4000, MAX_TITLE = 120;
    private static final Set<String> ROLES = Set.of("user", "assistant");
    static final int MAX_MEMORY_TEXT = 1000, MAX_MEMORY_TAGS = 12, MAX_TAG = 30;
    private static final Set<String> CATEGORIES = Set.of("preference", "routine", "reminder", "fact", "other");
    private static final List<String> MEMORY_FLAGS = List.of("pinned", "archived", "useAsContext");

    static final int MAX_FOCUS = 500, MAX_BLOCKS = 30, MAX_BLOCK_TEXT = 200;
    private static final Pattern ISO = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    static boolean handles(String type) {
        if (type == null) return false;
        return switch (type) {
            case "conversation", "memory", "planner_note" -> true;
            default -> false;
        };
    }

    static void check(String type, LocalDate date, Map<String, Object> d) {
        switch (type) {
            case "conversation" -> conversation(d);
            case "memory" -> memory(d);
            case "planner_note" -> plannerNote(date, d);
            default -> { }
        }
    }

    /**
     * {@code messages}: 1..40 objects {role, text, mid, at}; {@code mid} unique within the list.
     * Optional {@code title} 1..120 after trimming; required boolean {@code archived}.
     */
    private static void conversation(Map<String, Object> d) {
        Object title = d.get("title");
        if (title != null) {
            if (!(title instanceof String s)) { bad("conversation title must be text"); return; }
            String t = s.trim();
            if (t.isEmpty() || t.length() > MAX_TITLE) bad("conversation title must be 1 to " + MAX_TITLE + " characters");
            d.put("title", t);
        }
        Object archived = d.get("archived");
        if (archived == null) bad("conversation archived is required");
        if (!(archived instanceof Boolean)) bad("conversation archived must be true or false");

        Object v = d.get("messages");
        if (v == null) { bad("conversation messages is required"); return; }
        if (!(v instanceof List<?> list) || list.isEmpty() || list.size() > MAX_MESSAGES) {
            bad("conversation messages must be a list of 1 to " + MAX_MESSAGES + " messages");
            return;
        }
        List<Map<String, Object>> out = new ArrayList<>(list.size());
        Set<UUID> seen = new HashSet<>();
        for (Object o : list) {
            if (!(o instanceof Map<?, ?> raw)) { bad("conversation messages entries must be objects"); return; }
            @SuppressWarnings("unchecked") Map<String, Object> m = new LinkedHashMap<>((Map<String, Object>) raw);
            if (!(m.get("role") instanceof String r) || !ROLES.contains(r)) bad("messages role must be user or assistant");
            Object text = m.get("text");
            if (!(text instanceof String s)) { bad(text == null ? "messages text is required" : "messages text must be text"); return; }
            String t = s.trim();
            if (t.isEmpty()) bad("messages text is required");
            if (t.length() > MAX_MESSAGE_TEXT) bad("messages text is too long (max " + MAX_MESSAGE_TEXT + " characters)");
            m.put("text", t);
            UUID mid = null;
            try {
                if (!(m.get("mid") instanceof String id)) throw new IllegalArgumentException();
                mid = UUID.fromString(id);
                if (!mid.toString().equalsIgnoreCase(id)) throw new IllegalArgumentException();
            } catch (IllegalArgumentException e) {
                bad("messages mid must be a UUID");
            }
            if (!seen.add(mid)) bad("messages mid must be unique");
            try {
                if (!(m.get("at") instanceof String at)) throw new DateTimeParseException("", "", 0);
                Instant.parse(at);
            } catch (DateTimeParseException e) {
                bad("messages at must be an ISO instant");
            }
            out.add(m);
        }
        d.put("messages", out);
    }

    /**
     * Required {@code text} 1..1000 after trimming, stored trimmed and otherwise verbatim. Optional {@code category}
     * in {@link #CATEGORIES}; optional {@code tags} as at most 12 strings, each 1..30 after trimming and unique after
     * trimming (stored trimmed). Required booleans {@code pinned}, {@code archived}, {@code useAsContext}.
     */
    private static void memory(Map<String, Object> d) {
        Object text = d.get("text");
        if (!(text instanceof String s)) { bad(text == null ? "memory text is required" : "memory text must be text"); return; }
        String t = s.trim();
        if (t.isEmpty()) bad("memory text is required");
        if (t.length() > MAX_MEMORY_TEXT) bad("memory text is too long (max " + MAX_MEMORY_TEXT + " characters)");
        d.put("text", t);

        Object category = d.get("category");
        if (category != null && !(category instanceof String c && CATEGORIES.contains(c))) {
            bad("memory category must be one of preference, routine, reminder, fact, other");
        }

        Object tags = d.get("tags");
        if (tags != null) {
            if (!(tags instanceof List<?> list) || list.size() > MAX_MEMORY_TAGS) {
                bad("memory tags must be a list of at most " + MAX_MEMORY_TAGS + " tags");
                return;
            }
            List<String> out = new ArrayList<>(list.size());
            Set<String> seen = new HashSet<>();
            for (Object o : list) {
                if (!(o instanceof String tag)) { bad("memory tags entries must be text"); return; }
                String tt = tag.trim();
                if (tt.isEmpty() || tt.length() > MAX_TAG) bad("memory tags entries must be 1 to " + MAX_TAG + " characters");
                if (!seen.add(tt)) bad("memory tags must not repeat");
                out.add(tt);
            }
            d.put("tags", out);
        }

        for (String f : MEMORY_FLAGS) {
            Object v = d.get(f);
            if (v == null) bad("memory " + f + " is required");
            if (!(v instanceof Boolean)) bad("memory " + f + " must be true or false");
        }
    }

    /**
     * The record date is required and must be the week Monday. Optional {@code focus} at most 500 characters after
     * trimming (stored trimmed). Optional {@code blocks}: at most 30 objects, each with an ISO {@code date} inside
     * {@code [weekStart, weekStart + 6]}, {@code text} 1..200 after trimming (stored trimmed), and boolean {@code done}.
     */
    private static void plannerNote(LocalDate weekStart, Map<String, Object> d) {
        if (weekStart == null) bad("planner_note date is required (the week Monday)");
        if (weekStart.getDayOfWeek() != DayOfWeek.MONDAY) bad("planner_note date must be the week Monday");

        Object focus = d.get("focus");
        if (focus != null) {
            if (!(focus instanceof String s)) { bad("planner_note focus must be text"); return; }
            String f = s.trim();
            if (f.length() > MAX_FOCUS) bad("planner_note focus is too long (max " + MAX_FOCUS + " characters)");
            d.put("focus", f);
        }

        Object v = d.get("blocks");
        if (v == null) return;
        if (!(v instanceof List<?> list) || list.size() > MAX_BLOCKS) {
            bad("planner_note blocks must be a list of at most " + MAX_BLOCKS + " blocks");
            return;
        }
        LocalDate weekEnd = weekStart.plusDays(6);
        List<Map<String, Object>> out = new ArrayList<>(list.size());
        for (Object o : list) {
            if (!(o instanceof Map<?, ?> raw)) { bad("planner_note blocks entries must be objects"); return; }
            @SuppressWarnings("unchecked") Map<String, Object> b = new LinkedHashMap<>((Map<String, Object>) raw);
            LocalDate day = null;
            try {
                if (!(b.get("date") instanceof String s) || !ISO.matcher(s).matches()) throw new DateTimeParseException("", "", 0);
                day = LocalDate.parse(s);
            } catch (DateTimeParseException e) {
                bad("blocks date must be an ISO date (YYYY-MM-DD)");
            }
            if (day.isBefore(weekStart) || day.isAfter(weekEnd)) bad("blocks date must be within the planner week");
            Object text = b.get("text");
            if (!(text instanceof String s)) { bad(text == null ? "blocks text is required" : "blocks text must be text"); return; }
            String t = s.trim();
            if (t.isEmpty() || t.length() > MAX_BLOCK_TEXT) bad("blocks text must be 1 to " + MAX_BLOCK_TEXT + " characters");
            b.put("text", t);
            Object done = b.get("done");
            if (done == null) bad("blocks done is required");
            if (!(done instanceof Boolean)) bad("blocks done must be true or false");
            out.add(b);
        }
        d.put("blocks", out);
    }
}
