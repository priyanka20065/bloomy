package com.bloomly.web;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import static com.bloomly.web.RecordRules.bad;
import static com.bloomly.web.RecordRules.num;

/**
 * Condition hub rules for the wellness {@code wellness_log} check-in (one record per day, shared by all hubs).
 *
 * <p><b>Contract mirrored by the frontend.</b> Hub keys: {@code pcos, liver} (unchanged, not checked here) and the new
 * {@code thyroid, diabetes, anaemia, bp, migraine}. The same keys are accepted as {@code data.hub} of
 * {@code health_note} and {@code appointment} (appointments also accept {@code general}).
 *
 * <p>A {@code wellness_log} whose {@code data.hub} is one of the new keys may only contain these fields
 * (anything else is a 400):
 * <ul>
 *   <li>common: {@code hub, energy (1-5 int), sleepHours (0-24), sleepQuality (1-5 int), exerciseMin (0-600),
 *       steps (0-100000 int), mood (mood id), nutrition (object), notes (max 2000)}, plus the older pcos scales
 *       {@code acne, hairFall, skin, bloating} (0-3 int) so a day shared with another hub is not rejected;</li>
 *   <li>{@code symptoms}: list of at most 20 distinct ids from the hub's fixed set {@link #SYMPTOMS};</li>
 *   <li>hand-entered readings, stored exactly as entered, never interpreted. Ranges are checked wherever
 *       the field is present on a new-hub check-in, so a day shared by two hubs keeps both readings:
 *       {@code glucose_mg_dl} 20-600 (diabetes), {@code systolic} 60-260 whole and {@code diastolic} 30-160 whole
 *       (bp), {@code headache_level} 0-10 whole (migraine).</li>
 * </ul>
 * {@code symptoms} ids are checked against the set of {@code data.hub}. Water keeps using the {@code water} record.
 * A {@code wellness_log} without {@code hub}, or with pcos or liver, is validated exactly as before.
 */
final class ConditionHubRules {
    private ConditionHubRules() {}

    static final Set<String> NEW_HUBS = Set.of("thyroid", "diabetes", "anaemia", "bp", "migraine");

    static final Map<String, Set<String>> SYMPTOMS = Map.of(
            "thyroid", Set.of("fatigue", "cold_sensitivity", "heat_sensitivity", "hair_thinning", "dry_skin",
                    "weight_change", "palpitations", "constipation", "brain_fog", "low_mood"),
            "diabetes", Set.of("thirst", "frequent_urination", "fatigue", "blurred_vision", "hunger",
                    "numbness_tingling", "slow_healing", "dizziness"),
            "anaemia", Set.of("fatigue", "dizziness", "pale_skin", "shortness_of_breath", "cold_hands_feet",
                    "headache", "brittle_nails", "fast_heartbeat"),
            "bp", Set.of("headache", "dizziness", "blurred_vision", "chest_discomfort", "shortness_of_breath",
                    "nosebleed", "fatigue", "palpitations"),
            "migraine", Set.of("aura", "nausea", "light_sensitivity", "sound_sensitivity", "neck_tension",
                    "dizziness", "fatigue", "visual_disturbance"));

    private static final Set<String> ALLOWED = Set.of("hub", "energy", "sleepHours", "sleepQuality", "exerciseMin", "steps",
            "mood", "nutrition", "notes", "acne", "hairFall", "skin", "bloating", "symptoms",
            "glucose_mg_dl", "systolic", "diastolic", "headache_level");

    /** Called after the common wellness_log checks. */
    static void check(Map<String, Object> d) {
        Object hub = d.get("hub");
        if (hub == null) return;
        if (!(hub instanceof String h) || !RecordRules.HUBS.contains(h)) { bad("wellness_log hub must be one of " + new TreeSet<>(RecordRules.HUBS)); return; }
        if (!NEW_HUBS.contains(h)) return; // pcos and liver: unchanged
        for (String k : d.keySet()) if (!ALLOWED.contains(k)) bad("wellness_log field is not allowed for this hub");
        Object sy = d.get("symptoms");
        if (sy != null) {
            if (!(sy instanceof List<?> l) || l.size() > RecordRules.MAX_SYMPTOMS) { bad("wellness_log symptoms must be a list of at most " + RecordRules.MAX_SYMPTOMS + " ids"); return; }
            Set<Object> seen = new java.util.HashSet<>();
            for (Object s : l) {
                if (!(s instanceof String id) || !SYMPTOMS.get(h).contains(id)) bad("wellness_log symptoms has an id that is not known for this hub");
                if (!seen.add(s)) bad("wellness_log symptoms must not repeat");
            }
        }
        num(d, "glucose_mg_dl", 20, 600, false);
        num(d, "systolic", 60, 260, true);
        num(d, "diastolic", 30, 160, true);
        num(d, "headache_level", 0, 10, true);
    }
}
