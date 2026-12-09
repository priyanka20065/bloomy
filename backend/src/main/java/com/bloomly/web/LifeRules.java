package com.bloomly.web;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.bloomly.web.RecordRules.bad;
import static com.bloomly.web.RecordRules.num;
import static com.bloomly.web.WellbeingRules.oneOf;
import static com.bloomly.web.WellbeingRules.tags;
import static com.bloomly.web.WellbeingRules.time;

/**
 * Phase 7 record types: note, task, habit, habit_log, plus the new optional appointment fields.
 * Same style as {@link RecordRules}: unknown keys in data are ignored, a 400 names the failing field.
 * Strings are length-checked after trimming.
 */
final class LifeRules {
    private LifeRules() {}

    private static final Set<String> NOTE_KINDS = Set.of("text", "checklist");
    private static final Set<String> NOTE_COLORS = Set.of("cream", "peach", "lavender", "mist", "sage", "blush");
    private static final Set<String> LEVELS = Set.of("low", "medium", "high");
    private static final Set<String> TASK_CATEGORIES = Set.of("personal", "health", "work", "home", "errands", "self_care", "other");
    private static final Set<String> REPEATS = Set.of("none", "daily", "weekdays", "weekly", "monthly");
    private static final Set<String> PLANTS = Set.of("sunflower", "tulip", "daisy", "rose", "lavender", "cactus");
    private static final Set<String> APPT_KINDS = Set.of("doctor", "dentist", "therapy", "lab_test", "scan", "vaccination", "checkup", "other");
    private static final Pattern PHONE = Pattern.compile("^[+0-9() .-]{3,30}$");
    private static final Pattern ISO = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    static boolean handles(String type) {
        return switch (type) {
            case "note", "task", "habit", "habit_log" -> true;
            default -> false;
        };
    }

    static void check(String type, LocalDate date, Map<String, Object> d) {
        switch (type) {
            case "note" -> note(d);
            case "task" -> task(date, d);
            case "habit" -> habit(d);
            case "habit_log" -> habitLog(date, d);
            default -> { }
        }
    }

    private static void note(Map<String, Object> d) {
        oneOf(d, "kind", NOTE_KINDS, true);
        String title = text(d, "title", 0, 120, "note");
        String body = text(d, "body", 0, 20000, "note");
        int items = checklist(d, "items", 100, "note");
        if (title.isEmpty() && body.isEmpty() && items == 0) bad("note needs a title, some text or a checklist item");
        oneOf(d, "color", NOTE_COLORS, false);
        bool(d, "pinned", "note");
        bool(d, "archived", "note");
        tags(d);
        Object a = d.get("attachments");
        if (a == null) return;
        if (!(a instanceof List<?> l) || l.size() > 10) { bad("attachments must be a list of at most 10 file ids"); return; }
        Set<Object> seen = new HashSet<>();
        for (Object o : l) {
            try {
                if (!(o instanceof String s)) throw new IllegalArgumentException();
                UUID.fromString(s);
            } catch (IllegalArgumentException e) {
                bad("attachments entries must be UUIDs");
            }
            if (!seen.add(o)) bad("attachments must not repeat");
        }
    }

    private static void task(LocalDate date, Map<String, Object> d) {
        text(d, "title", 1, 200, "task");
        text(d, "notes", 0, 2000, "task");
        bool(d, "done", "task");
        isoDate(d, "doneOn");
        time(d, "dueTime");
        if (d.get("dueTime") != null && date == null) bad("dueTime needs a due date");
        oneOf(d, "priority", LEVELS, false);
        oneOf(d, "category", TASK_CATEGORIES, false);
        oneOf(d, "energy", LEVELS, false);
        oneOf(d, "repeat", REPEATS, false);
        if (d.get("repeat") != null && !"none".equals(d.get("repeat")) && date == null) bad("repeat needs a due date");
        checklist(d, "subtasks", 30, "task");
        oneOf(d, "addedBy", Set.of("partner"), false);
        num(d, "timesDone", 0, 100000, true);
        isoDate(d, "lastDoneOn");
    }

    private static void habit(Map<String, Object> d) {
        text(d, "name", 1, 60, "habit");
        oneOf(d, "plant", PLANTS, true);
        Object days = d.get("days");
        if (days != null) {
            if (!(days instanceof List<?> l) || l.isEmpty() || l.size() > 7) { bad("days must be a list of 1 to 7 weekdays (0-6)"); return; }
            Set<Object> seen = new HashSet<>();
            for (Object o : l) {
                if (!(o instanceof Number n) || n.doubleValue() != Math.rint(n.doubleValue()) || n.doubleValue() < 0 || n.doubleValue() > 6) bad("days entries must be whole numbers 0 to 6");
                if (!seen.add(((Number) o).intValue())) bad("days must not repeat");
            }
        }
        num(d, "target", 1, 20, true);
        text(d, "unit", 0, 20, "habit");
        time(d, "reminderTime");
        bool(d, "archived", "habit");
        text(d, "why", 0, 200, "habit");
    }

    private static void habitLog(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("habit_log needs a date");
        try {
            if (!(d.get("habitId") instanceof String s)) throw new IllegalArgumentException();
            UUID.fromString(s);
        } catch (IllegalArgumentException e) {
            bad("habitId must be a UUID");
        }
        num(d, "count", 0, 20, true, true);
        text(d, "note", 0, 300, "habit_log");
    }

    static void appointmentExtras(Map<String, Object> d) {
        oneOf(d, "kind", APPT_KINDS, false);
        num(d, "durationMin", 5, 600, true);
        num(d, "remindBefore", 0, 10080, true);
        Object q = d.get("questions");
        if (q != null) {
            if (!(q instanceof List<?> l) || l.size() > 20) { bad("questions must be a list of at most 20 questions"); return; }
            for (Object o : l) {
                if (!(o instanceof String s) || s.trim().isEmpty() || s.trim().length() > 200) bad("questions entries must be 1 to 200 characters");
            }
        }
        text(d, "notes", 0, 2000, "appointment");
        Object p = d.get("phone");
        if (p != null && !(p instanceof String s && PHONE.matcher(s).matches())) bad("phone must be 3 to 30 digits, spaces or + ( ) . -");
    }

    /** Trimmed text; returns the trimmed value ("" when missing). */
    private static String text(Map<String, Object> d, String k, int min, int max, String what) {
        Object v = d.get(k);
        if (v == null) {
            if (min > 0) bad(what + " " + k + " is required");
            return "";
        }
        if (!(v instanceof String s)) { bad(what + " " + k + " must be text"); return ""; }
        String t = s.trim();
        if (t.length() < min) bad(what + " " + k + " is required");
        if (t.length() > max) bad(what + " " + k + " is too long (max " + max + " characters)");
        return t;
    }

    /** List of {text, done} objects; returns its size. */
    private static int checklist(Map<String, Object> d, String k, int max, String what) {
        Object v = d.get(k);
        if (v == null) return 0;
        if (!(v instanceof List<?> l) || l.size() > max) { bad(k + " must be a list of at most " + max + " entries"); return 0; }
        for (Object o : l) {
            if (!(o instanceof Map<?, ?> raw)) { bad(k + " entries must be objects"); return 0; }
            @SuppressWarnings("unchecked") Map<String, Object> it = (Map<String, Object>) raw;
            text(it, "text", 1, 200, k + " entry");
            bool(it, "done", k + " entry");
        }
        return l.size();
    }

    private static void bool(Map<String, Object> d, String k, String what) {
        if (d.get(k) != null && !(d.get(k) instanceof Boolean)) bad(what + " " + k + " must be true or false");
    }

    private static void isoDate(Map<String, Object> d, String k) {
        Object v = d.get(k);
        if (v == null) return;
        if (!(v instanceof String s) || !ISO.matcher(s).matches()) { bad(k + " must be an ISO date (YYYY-MM-DD)"); return; }
        try {
            LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            bad(k + " is not a valid date");
        }
    }
}
