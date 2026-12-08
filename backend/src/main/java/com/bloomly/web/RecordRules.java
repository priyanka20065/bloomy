package com.bloomly.web;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Light validation for the Period Tracker record types. Other record types are not checked here
 * and keep working as before.
 * <ul>
 *   <li>{@code period}: {@code data.start} ISO date, optional {@code data.end} ISO date on or after start,
 *       at most 15 days long; the record date, when given, must equal start.</li>
 *   <li>{@code cycle_log}: {@code flow} one of {@link #FLOWS}, {@code symptoms} a list of at most 20 known ids,
 *       optional {@code other} (500 chars), {@code mood} (40 chars) and {@code notes} (2000 chars).</li>
 *   <li>Phase 4B: {@code wellness_log}, {@code weight_log}, {@code lab_result}, {@code health_note} and
 *       {@code appointment}; see the backend README for the ranges.</li>
 * </ul>
 */
final class RecordRules {
    private RecordRules() {}

    static final Set<String> FLOWS = Set.of("none", "spotting", "light", "medium", "heavy");
    static final Set<String> SYMPTOMS = Set.of("cramps", "bloating", "headache", "acne", "breast_tenderness",
            "mood_changes", "fatigue", "backache", "nausea", "cravings", "insomnia");
    static final int MAX_SPAN_DAYS = 15, MAX_SYMPTOMS = 20, MAX_NOTES = 2000, MAX_OTHER = 500, MAX_MOOD = 40;
    private static final Pattern ISO = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    static void check(String type, LocalDate date, Map<String, Object> data) {
        if ("period".equals(type)) period(date, data);
        else if ("cycle_log".equals(type)) cycleLog(date, data);
        else if ("wellness_log".equals(type)) wellnessLog(date, data);
        else if ("weight_log".equals(type)) weightLog(date, data);
        else if ("lab_result".equals(type)) labResult(date, data);
        else if ("health_note".equals(type)) healthNote(date, data);
        else if ("appointment".equals(type)) appointment(date, data);
        else if ("meal".equals(type)) meal(date, data);
        else if ("water".equals(type)) water(data);
        else if (CareRules.handles(type)) CareRules.check(type, date, data);
        else if (CompanionRules.handles(type)) CompanionRules.check(type, date, data);
        else if (LifeRules.handles(type)) LifeRules.check(type, date, data);
        else WellbeingRules.check(type, date, data);
    }

    static final Set<String> LAB_TESTS = Set.of("alt", "ast", "ggt", "alp", "bilirubin", "albumin", "platelets",
            "triglycerides", "hba1c", "fasting_glucose", "fibroscan_cap", "fibroscan_kpa");
    static final Set<String> HUBS = Set.of("pcos", "liver", "thyroid", "diabetes", "anaemia", "bp", "migraine");
    static final Set<String> APPT_HUBS = Set.of("pcos", "liver", "thyroid", "diabetes", "anaemia", "bp", "migraine", "general");
    private static final Pattern ID = Pattern.compile("^[a-z][a-z0-9_]{0,39}$");
    static final Pattern HHMM = Pattern.compile("^([01]\\d|2[0-3]):[0-5]\\d$");

    private static void wellnessLog(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("wellness_log needs a date");
        num(d, "energy", 1, 5, true);
        num(d, "sleepHours", 0, 24, false);
        num(d, "sleepQuality", 1, 5, true);
        num(d, "acne", 0, 3, true);
        num(d, "hairFall", 0, 3, true);
        num(d, "skin", 0, 3, true);
        num(d, "bloating", 0, 3, true);
        num(d, "exerciseMin", 0, 600, false);
        num(d, "steps", 0, 100000, true);
        Object mood = d.get("mood");
        if (mood != null && !(mood instanceof String m && ID.matcher(m).matches())) bad("wellness_log mood must be a mood id");
        Object n = d.get("nutrition");
        if (n != null) {
            if (!(n instanceof Map<?, ?> raw)) { bad("wellness_log nutrition must be an object"); return; }
            @SuppressWarnings("unchecked") Map<String, Object> nm = (Map<String, Object>) raw;
            num(nm, "veg", 0, 20, false);
            num(nm, "sugaryDrinks", 0, 20, false);
            num(nm, "friedMeals", 0, 10, false);
            num(nm, "alcoholUnits", 0, 50, false);
        }
        str(d, "notes", 2000, false, "wellness_log");
        ConditionHubRules.check(d);
    }

    private static void weightLog(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("weight_log needs a date");
        num(d, "kg", 20, 400, false, true);
    }

    private static void labResult(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("lab_result needs a date");
        if (!(d.get("test") instanceof String t) || !LAB_TESTS.contains(t)) bad("lab_result test must be one of " + new java.util.TreeSet<>(LAB_TESTS));
        num(d, "value", 0, 1_000_000, false, true);
        str(d, "unit", 20, true, "lab_result");
        str(d, "labName", 120, false, "lab_result");
        str(d, "notes", 1000, false, "lab_result");
    }

    private static void healthNote(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("health_note needs a date");
        if (!(d.get("hub") instanceof String h) || !HUBS.contains(h)) bad("health_note hub must be one of " + new java.util.TreeSet<>(HUBS));
        str(d, "title", 120, true, "health_note");
        str(d, "body", 5000, true, "health_note");
    }

    private static void appointment(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("appointment needs a date");
        Object time = d.get("time");
        if (time != null && !(time instanceof String s && HHMM.matcher(s).matches())) bad("appointment time must be HH:mm");
        str(d, "doctor", 120, true, "appointment");
        str(d, "place", 200, false, "appointment");
        str(d, "reason", 500, false, "appointment");
        Object hub = d.get("hub");
        if (hub != null && !(hub instanceof String h && APPT_HUBS.contains(h))) bad("appointment hub must be one of " + new java.util.TreeSet<>(APPT_HUBS));
        if (d.get("done") != null && !(d.get("done") instanceof Boolean)) bad("appointment done must be true or false");
        LifeRules.appointmentExtras(d);
    }

    static final Set<String> MEAL_TYPES = Set.of("breakfast", "lunch", "dinner", "snack");
    static final Set<String> MEAL_SOURCES = Set.of("manual", "database", "scan");
    static final int MAX_MEAL_ITEMS = 30;
    private static final String[] MACROS = {"protein", "carbs", "fat", "fiber"};
    private static final Pattern FOOD_ID = Pattern.compile("^[a-z0-9][a-z0-9_-]{0,59}$");

    /** Phase 5 water: {@code ml} required, 1..5000. */
    private static void water(Map<String, Object> d) {
        num(d, "ml", 1, 5000, false, true);
    }

    /**
     * Phase 5 meal: mealType, name, kcal required; items (max 30) optional so the older flat payload still validates.
     * Totals must be consistent with the items when there are items: |total - sum| <= max(2, 2% of the sum).
     */
    private static void meal(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("meal needs a date");
        if (!(d.get("mealType") instanceof String t) || !MEAL_TYPES.contains(t)) bad("meal mealType must be one of " + new java.util.TreeSet<>(MEAL_TYPES));
        str(d, "name", 120, true, "meal");
        num(d, "kcal", 0, 20000, false, true);
        for (String m : MACROS) num(d, m, 0, 3000, false);
        Object src = d.get("source");
        if (src != null && !(src instanceof String s && MEAL_SOURCES.contains(s))) bad("meal source must be one of " + new java.util.TreeSet<>(MEAL_SOURCES));
        Object time = d.get("time");
        if (time != null && !(time instanceof String s && HHMM.matcher(s).matches())) bad("meal time must be HH:mm");
        str(d, "notes", 1000, false, "meal");
        if (d.get("photo") != null) bad("meal photo is not supported yet");
        Object items = d.get("items");
        if (items == null) return;
        if (!(items instanceof List<?> list)) { bad("meal items must be a list"); return; }
        if (list.size() > MAX_MEAL_ITEMS) bad("meal items can hold at most " + MAX_MEAL_ITEMS + " items");
        double[] sum = new double[5];
        for (Object o : list) {
            if (!(o instanceof Map<?, ?> raw)) { bad("meal items must be objects"); return; }
            @SuppressWarnings("unchecked") Map<String, Object> it = (Map<String, Object>) raw;
            str(it, "name", 120, true, "meal item");
            Object fid = it.get("foodId");
            if (fid != null && !(fid instanceof String s && FOOD_ID.matcher(s).matches())) bad("meal item foodId is not valid");
            num(it, "servings", 0.25, 20, false);
            num(it, "grams", 0, 10000, false);
            num(it, "kcal", 0, 5000, false, true);
            for (String m : MACROS) num(it, m, 0, 1000, false);
            sum[0] += ((Number) it.get("kcal")).doubleValue();
            for (int i = 0; i < MACROS.length; i++) if (it.get(MACROS[i]) instanceof Number n) sum[i + 1] += n.doubleValue();
        }
        if (list.isEmpty()) return;
        close("kcal", d.get("kcal"), sum[0]);
        for (int i = 0; i < MACROS.length; i++) if (d.get(MACROS[i]) != null) close(MACROS[i], d.get(MACROS[i]), sum[i + 1]);
    }

    private static void close(String k, Object total, double sum) {
        double t = ((Number) total).doubleValue();
        if (Math.abs(t - sum) > Math.max(2, 0.02 * sum)) bad("meal " + k + " must equal the sum of its items (" + Math.round(sum * 10) / 10.0 + ")");
    }

    static void num(Map<String, Object> d, String k, double min, double max, boolean integer) {
        num(d, k, min, max, integer, false);
    }

    static void num(Map<String, Object> d, String k, double min, double max, boolean integer, boolean required) {
        Object v = d.get(k);
        if (v == null) {
            if (required) bad("" + k + " is required");
            return;
        }
        if (!(v instanceof Number n) || Double.isNaN(n.doubleValue()) || Double.isInfinite(n.doubleValue())) { bad(k + " must be a number"); return; }
        double x = n.doubleValue();
        if (x < min || x > max) bad(k + " must be between " + min + " and " + max);
        if (integer && x != Math.rint(x)) bad(k + " must be a whole number");
    }

    static void str(Map<String, Object> d, String k, int max, boolean required, String what) {
        Object v = d.get(k);
        if (v == null) {
            if (required) bad(what + " " + k + " is required");
            return;
        }
        if (!(v instanceof String s)) { bad(what + " " + k + " must be text"); return; }
        if (required && s.isBlank()) bad(what + " " + k + " is required");
        if (s.length() > max) bad(what + " " + k + " is too long (max " + max + " characters)");
    }

    private static void period(LocalDate date, Map<String, Object> d) {
        LocalDate start = isoDate(d.get("start"), "period data.start");
        if (start == null) bad("period data.start is required (YYYY-MM-DD)");
        if (d.get("end") != null) {
            LocalDate end = isoDate(d.get("end"), "period data.end");
            if (end.isBefore(start)) bad("period data.end must not be before data.start");
            if (ChronoUnit.DAYS.between(start, end) + 1 > MAX_SPAN_DAYS) {
                bad("A period can span at most " + MAX_SPAN_DAYS + " days");
            }
        }
        if (date != null && !date.equals(start)) bad("period record date must equal data.start");
    }

    private static void cycleLog(LocalDate date, Map<String, Object> d) {
        if (date == null) bad("cycle_log needs a date");
        Object flow = d.get("flow");
        if (!(flow instanceof String f) || !FLOWS.contains(f)) bad("cycle_log flow must be one of " + List.of("none", "spotting", "light", "medium", "heavy"));
        Object symptoms = d.get("symptoms");
        if (symptoms != null) {
            if (!(symptoms instanceof List<?> l)) { bad("cycle_log symptoms must be a list"); return; }
            if (l.size() > MAX_SYMPTOMS) bad("cycle_log symptoms can hold at most " + MAX_SYMPTOMS + " items");
            for (Object s : l) {
                if (!(s instanceof String id) || !SYMPTOMS.contains(id)) bad("Unknown symptom '" + s + "'");
            }
        }
        text(d.get("other"), "other", MAX_OTHER);
        text(d.get("mood"), "mood", MAX_MOOD);
        text(d.get("notes"), "notes", MAX_NOTES);
    }

    private static void text(Object v, String name, int max) {
        if (v == null) return;
        if (!(v instanceof String s)) bad("cycle_log " + name + " must be text");
        else if (s.length() > max) bad("cycle_log " + name + " is too long (max " + max + " characters)");
    }

    private static LocalDate isoDate(Object v, String what) {
        if (v == null) return null;
        if (!(v instanceof String s) || !ISO.matcher(s).matches()) { bad(what + " must be an ISO date (YYYY-MM-DD)"); return null; }
        try {
            return LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            bad(what + " is not a valid date");
            return null;
        }
    }

    static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
