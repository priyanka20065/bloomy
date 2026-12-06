package com.bloomly.web;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import static com.bloomly.web.RecordRules.bad;
import static com.bloomly.web.RecordRules.num;
import static com.bloomly.web.RecordRules.str;
/**
 * Phase 6 record types: mood_log, journal_entry, sleep_log, steps_log, activity_log, voice_entry.
 * Same style as {@link RecordRules}: unknown keys inside data are ignored, a 400 names the failing field.
 */
final class WellbeingRules {
    private WellbeingRules() {}
    static final Set<String> MOODS = Set.of("happy", "excited", "calm", "okay", "sad", "anxious", "stressed", "irritated", "tired");
    private static final Set<String> MOOD_SOURCES = Set.of("manual", "voice", "checkin");
    private static final Set<String> KINDS = Set.of("journal", "gratitude");
    private static final Set<String> STEP_SOURCES = Set.of("manual", "device");
    private static final Set<String> CATEGORIES = Set.of("walking", "yoga", "stretching", "beginner", "home", "relaxation", "other");
    private static final Set<String> INTENSITIES = Set.of("light", "moderate", "vigorous");
    private static final Set<String> VOICE_SLEEP = Set.of("good", "okay", "poor");
    private static final Pattern TAG = Pattern.compile("^[a-z][a-z0-9_-]{0,29}$");
    private static final Pattern ROUTINE = Pattern.compile("^[a-z0-9-]{1,40}$");
    private static final Pattern LANGUAGE = Pattern.compile("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$");
    static void check(String type, LocalDate date, Map<String, Object> d) {
        switch (type) {
            case "mood_log" -> moodLog(date, d);
            case "journal_entry" -> journalEntry(date, d);
            case "sleep_log" -> sleepLog(date, d);
            case "steps_log" -> stepsLog(date, d);
            case "activity_log" -> activityLog(date, d);
            case "voice_entry" -> voiceEntry(date, d);
            default -> { }
        }
    }
    private static void needDate(String type, LocalDate date) {
        if (date == null) bad(type + " needs a date");
    }
    private static void moodLog(LocalDate date, Map<String, Object> d) {
        needDate("mood_log", date);
        oneOf(d, "mood", MOODS, true);
        num(d, "intensity", 1, 5, true);
        time(d, "time");
        tags(d);
        str(d, "note", 2000, false, "mood_log");
        oneOf(d, "source", MOOD_SOURCES, false);
    }
    private static void journalEntry(LocalDate date, Map<String, Object> d) {
        needDate("journal_entry", date);
        oneOf(d, "kind", KINDS, true);
        str(d, "title", 120, false, "journal_entry");
        if ("journal".equals(d.get("kind"))) {
            String text = trimmed(d, "text", true);
            if (text.isEmpty() || text.length() > 10000) bad("text must be 1 to 10000 characters");
        } else {
            Object items = d.get("items");
            if (!(items instanceof List<?> l) || l.isEmpty() || l.size() > 5) { bad("items must be a list of 1 to 5 entries"); return; }
            for (Object o : l) {
                if (!(o instanceof String s) || s.trim().isEmpty() || s.trim().length() > 200) bad("items entries must be 1 to 200 characters");
            }
            str(d, "text", 2000, false, "journal_entry");
        }
    }
    private static void sleepLog(LocalDate date, Map<String, Object> d) {
        needDate("sleep_log", date);
        int bed = minutes(d, "bedTime");
        int wake = minutes(d, "wakeTime");
        int expected = ((wake - bed) % 1440 + 1440) % 1440;
        if (expected == 0) bad("wakeTime must differ from bedTime");
        num(d, "durationMin", 0, 1440, true, true);
        if (((Number) d.get("durationMin")).intValue() != expected) bad("durationMin must equal the time between bedTime and wakeTime (" + expected + ")");
        num(d, "quality", 1, 5, true);
        num(d, "morningEnergy", 1, 5, true);
        num(d, "awakenings", 0, 20, true);
        str(d, "notes", 1000, false, "sleep_log");
    }
    private static void stepsLog(LocalDate date, Map<String, Object> d) {
        needDate("steps_log", date);
        num(d, "steps", 0, 100000, true, true);
        num(d, "distanceKm", 0, 200, false);
        oneOf(d, "source", STEP_SOURCES, false);
    }
    private static void activityLog(LocalDate date, Map<String, Object> d) {
        needDate("activity_log", date);
        oneOf(d, "category", CATEGORIES, true);
        String name = trimmed(d, "name", true);
        if (name.isEmpty() || name.length() > 120) bad("name must be 1 to 120 characters");
        num(d, "durationMin", 1, 600, true, true);
        oneOf(d, "intensity", INTENSITIES, false);
        time(d, "time");
        num(d, "distanceKm", 0, 200, false);
        num(d, "kcal", 0, 3000, true);
        Object r = d.get("routineId");
        if (r != null && !(r instanceof String s && ROUTINE.matcher(s).matches())) bad("routineId must match " + ROUTINE.pattern());
        str(d, "notes", 1000, false, "activity_log");
    }
    private static void voiceEntry(LocalDate date, Map<String, Object> d) {
        needDate("voice_entry", date);
        String t = trimmed(d, "transcript", true);
        if (t.isEmpty() || t.length() > 20000) bad("transcript must be 1 to 20000 characters");
        time(d, "time");
        num(d, "durationSec", 0, 3600, true);
        Object moods = d.get("moods");
        if (moods != null) {
            if (!(moods instanceof List<?> l) || l.size() > 5) { bad("moods must be a list of at most 5 moods"); return; }
            Set<Object> seen = new HashSet<>();
            for (Object m : l) {
                if (!(m instanceof String s) || !MOODS.contains(s)) bad("moods contains an unknown mood '" + m + "'");
                if (!seen.add(m)) bad("moods must not repeat");
            }
        }
        Object sy = d.get("symptoms");
        if (sy != null) {
            if (!(sy instanceof List<?> l) || l.size() > 20) { bad("symptoms must be a list of at most 20 symptoms"); return; }
            for (Object s : l) {
                if (!(s instanceof String id) || !RecordRules.SYMPTOMS.contains(id)) bad("symptoms contains an unknown symptom '" + s + "'");
            }
        }
        oneOf(d, "sleep", VOICE_SLEEP, false);
        tags(d);
        Object f = d.get("audioFileId");
        if (f != null) {
            try {
                if (!(f instanceof String s)) throw new IllegalArgumentException();
                UUID.fromString(s);
            } catch (IllegalArgumentException e) {
                bad("audioFileId must be a UUID");
            }
        }
        Object lang = d.get("language");
        if (lang != null && !(lang instanceof String s && s.length() <= 20 && LANGUAGE.matcher(s).matches())) bad("language must be a language code such as en or en-US");
        if (d.get("edited") != null && !(d.get("edited") instanceof Boolean)) bad("edited must be true or false");
    }
    private static String trimmed(Map<String, Object> d, String k, boolean required) {
        Object v = d.get(k);
        if (!(v instanceof String s)) {
            bad(v == null && required ? k + " is required" : k + " must be text");
            return "";
        }
        return s.trim();
    }
    static void oneOf(Map<String, Object> d, String k, Set<String> allowed, boolean required) {
        Object v = d.get(k);
        if (v == null && !required) return;
        if (!(v instanceof String s) || !allowed.contains(s)) bad(k + " must be one of " + new TreeSet<>(allowed));
    }
    static void time(Map<String, Object> d, String k) {
        Object v = d.get(k);
        if (v != null && !(v instanceof String s && RecordRules.HHMM.matcher(s).matches())) bad(k + " must be HH:mm");
    }
    private static int minutes(Map<String, Object> d, String k) {
        if (d.get(k) == null) bad(k + " is required (HH:mm)");
        if (!(d.get(k) instanceof String s && RecordRules.HHMM.matcher(s).matches())) bad(k + " must be HH:mm");
        String s = (String) d.get(k);
        return Integer.parseInt(s.substring(0, 2)) * 60 + Integer.parseInt(s.substring(3));
    }
    static void tags(Map<String, Object> d) {
        Object v = d.get("tags");
        if (v == null) return;
        if (!(v instanceof List<?> l) || l.size() > 12) { bad("tags must be a list of at most 12 tags"); return; }
        Set<Object> seen = new HashSet<>();
        for (Object t : l) {
            if (!(t instanceof String s) || !TAG.matcher(s).matches()) bad("tags entries must match " + TAG.pattern());
            if (!seen.add(t)) bad("tags must not repeat");
        }
    }
}
