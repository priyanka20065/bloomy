package com.bloomly.web;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** Validation for the user's profile JSON. Unknown keys are allowed; known onboarding keys are type checked. */
final class ProfileRules {
    private ProfileRules() {}

    static final int MAX_BYTES = 64 * 1024;
    static final int MAX_KEYS = 200;
    static final int MAX_ITEM_CHARS = 40, MAX_NAME_CHARS = 30, MAX_UNLOCKED = 100, MAX_COUNT = 100_000;
    private static final List<String> ITEM_KEYS =
            List.of("bunnyOutfit", "bunnyBow", "bunnyHat", "bunnyAccessory", "bunnyBackground");
    private static final List<String> COUNT_KEYS =
            List.of("bunnyActiveDays", "bunnyWaterGoalDays", "bunnyMealsLogged", "bunnyPeriodDaysLogged");
    private static final List<String> DATE_KEYS = List.of("bunnyLastActiveDay", "bunnyCountedThrough");
    private static final List<String> SEX_VALUES = List.of("female", "male", "other", "prefer_not");
    private static final Pattern KEY = Pattern.compile("^[A-Za-z][A-Za-z0-9_]{0,59}$");
    private static final Pattern TIME = Pattern.compile("^([01]\\d|2[0-3]):[0-5]\\d$");

    static void check(Map<String, Object> p, ObjectMapper mapper) {
        if (p.size() > MAX_KEYS) bad("Profile has too many keys (max " + MAX_KEYS + ")");
        for (String k : p.keySet()) {
            if (k == null || !KEY.matcher(k).matches()) bad("Invalid profile key '" + k + "'");
        }
        try {
            if (mapper.writeValueAsBytes(p).length > MAX_BYTES) {
                throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Profile is too large (max 64KB)");
            }
        } catch (JsonProcessingException e) {
            bad("Invalid profile");
        }
        Object sex = p.get("sex");
        if (sex != null && !(sex instanceof String s && SEX_VALUES.contains(s))) {
            bad("sex must be one of female, male, other, prefer_not");
        }
        intRange(p, "age", 10, 120);
        numRange(p, "heightCm", 50, 260);
        numRange(p, "weightKg", 20, 400);
        intRange(p, "cycleLength", 15, 60);
        intRange(p, "periodLength", 1, 15);
        intRange(p, "waterGoalMl", 500, 6000);
        intRange(p, "calorieTargetKcal", 800, 6000);
        waterReminders(p);
        intRange(p, "sleepGoalMin", 240, 720);
        bedtimeReminder(p);
        activityGoals(p);
        intRange(p, "onboardingStep", 0, 20);
        time(p, "wakeTime");
        time(p, "bedTime");
        Object d = p.get("lastPeriodStart");
        if (d != null) {
            try {
                if (!(d instanceof String s) || LocalDate.parse(s).isAfter(LocalDate.now())) {
                    bad("lastPeriodStart must be an ISO date (YYYY-MM-DD) that is not in the future");
                }
            } catch (DateTimeParseException e) {
                bad("lastPeriodStart must be an ISO date (YYYY-MM-DD) that is not in the future");
            }
        }
        if (p.get("onboardingCompleted") != null && !(p.get("onboardingCompleted") instanceof Boolean)) {
            bad("onboardingCompleted must be a boolean");
        }
        if (p.containsKey("structuredMedicines") && !(p.get("structuredMedicines") instanceof Boolean)) {
            bad("structuredMedicines must be a boolean");
        }
        for (String k : ITEM_KEYS) {
            Object v = p.get(k);
            if (v != null && !(v instanceof String s && s.length() <= MAX_ITEM_CHARS)) {
                bad(k + " must be a string of at most " + MAX_ITEM_CHARS + " characters");
            }
        }
        Object name = p.get("bunnyName");
        if (name != null && !(name instanceof String s && !s.trim().isEmpty() && s.trim().length() <= MAX_NAME_CHARS)) {
            bad("bunnyName must be 1 to " + MAX_NAME_CHARS + " characters");
        }
        Object un = p.get("bunnyUnlocked");
        if (un != null && !(un instanceof List<?> l && l.size() <= MAX_UNLOCKED
                && l.stream().allMatch(x -> x instanceof String s && BunnyItems.UNLOCKABLE_IDS.contains(s)))) {
            bad("bunnyUnlocked must be a list of up to " + MAX_UNLOCKED + " unlockable item ids");
        }
        for (String k : COUNT_KEYS) intRange(p, k, 0, MAX_COUNT);
        for (String k : DATE_KEYS) isoDate(p, k);
    }

    /** Once structured medicine mode is stored, profile updates cannot clear or remove it. */
    static void checkTransition(Map<String, Object> oldProfile, Map<String, Object> newProfile) {
        boolean wasStructured = oldProfile != null && Boolean.TRUE.equals(oldProfile.get("structuredMedicines"));
        boolean remainsStructured = newProfile != null && Boolean.TRUE.equals(newProfile.get("structuredMedicines"));
        if (wasStructured && !remainsStructured) {
            bad("structuredMedicines cannot be changed or removed after it is true");
        }
    }

    /** waterReminders: {enabled: boolean, everyMin: whole 30..240, from: HH:mm, to: HH:mm}; all four required when present. */
    private static void waterReminders(Map<String, Object> p) {
        Object v = p.get("waterReminders");
        if (v == null) return;
        if (!(v instanceof Map<?, ?> raw)) { bad("waterReminders must be an object"); return; }
        @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) raw;
        if (!(m.get("enabled") instanceof Boolean)) bad("waterReminders.enabled must be true or false");
        intRange(m, "everyMin", 30, 240);
        if (m.get("everyMin") == null) bad("waterReminders.everyMin is required");
        for (String k : List.of("from", "to")) {
            if (!(m.get(k) instanceof String s && TIME.matcher(s).matches())) bad("waterReminders." + k + " must be a time in HH:mm format");
        }
    }

    /** bedtimeReminder: {enabled: boolean, time: HH:mm, minutesBefore: whole 0..120}; all three required when present. */
    private static void bedtimeReminder(Map<String, Object> p) {
        Map<String, Object> m = object(p, "bedtimeReminder");
        if (m == null) return;
        if (!(m.get("enabled") instanceof Boolean)) bad("bedtimeReminder.enabled must be true or false");
        if (!(m.get("time") instanceof String s && TIME.matcher(s).matches())) bad("bedtimeReminder.time must be a time in HH:mm format");
        nested(m, "bedtimeReminder", "minutesBefore", 0, 120);
    }
    /** activityGoals: {stepsPerDay: 1000..50000, activeMinPerWeek: 30..1500, workoutsPerWeek: 0..21}, whole numbers, all required when present. */
    private static void activityGoals(Map<String, Object> p) {
        Map<String, Object> m = object(p, "activityGoals");
        if (m == null) return;
        nested(m, "activityGoals", "stepsPerDay", 1000, 50000);
        nested(m, "activityGoals", "activeMinPerWeek", 30, 1500);
        nested(m, "activityGoals", "workoutsPerWeek", 0, 21);
    }
    private static Map<String, Object> object(Map<String, Object> p, String key) {
        Object v = p.get(key);
        if (v == null) return null;
        if (!(v instanceof Map<?, ?> raw)) { bad(key + " must be an object"); return null; }
        @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) raw;
        return m;
    }
    private static void nested(Map<String, Object> m, String parent, String key, int min, int max) {
        Object v = m.get(key);
        boolean whole = v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte;
        if (!whole || ((Number) v).longValue() < min || ((Number) v).longValue() > max) {
            bad(parent + "." + key + " must be a whole number between " + min + " and " + max);
        }
    }
    /** Accepts a string parsable by LocalDate.parse (format only; future dates are allowed). */
    private static void isoDate(Map<String, Object> p, String key) {
        Object v = p.get(key);
        if (v == null) return;
        try {
            if (!(v instanceof String s)) {
                bad(key + " must be an ISO date (YYYY-MM-DD)");
                return;
            }
            LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            bad(key + " must be an ISO date (YYYY-MM-DD)");
        }
    }

    private static void intRange(Map<String, Object> p, String key, int min, int max) {
        Object v = p.get(key);
        if (v == null) return;
        boolean whole = v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte;
        if (!whole || ((Number) v).longValue() < min || ((Number) v).longValue() > max) {
            bad(key + " must be a whole number between " + min + " and " + max);
        }
    }

    private static void numRange(Map<String, Object> p, String key, double min, double max) {
        Object v = p.get(key);
        if (v == null) return;
        if (!(v instanceof Number n) || n.doubleValue() < min || n.doubleValue() > max) {
            bad(key + " must be a number between " + (int) min + " and " + (int) max);
        }
    }

    private static void time(Map<String, Object> p, String key) {
        Object v = p.get(key);
        if (v != null && !(v instanceof String s && TIME.matcher(s).matches())) {
            bad(key + " must be a time in HH:mm format");
        }
    }

    private static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
