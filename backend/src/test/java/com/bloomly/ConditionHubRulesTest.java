package com.bloomly;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Condition hubs: hub keys, per-hub check-in fields, symptom id sets and hand-entered reading ranges. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class ConditionHubRulesTest {
    private static final List<String> NEW = List.of("thyroid", "diabetes", "anaemia", "bp", "migraine");
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private String token() throws Exception {
        String email = "h" + UUID.randomUUID() + "@example.com";
        String res = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "T", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("token").asText();
    }

    private ResultActions rec(String t, String type, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> in = new HashMap<>();
        in.put("clientId", UUID.randomUUID().toString());
        if (date != null) in.put("date", date);
        in.put("data", data);
        return mvc.perform(post("/api/records/" + type).header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(in)));
    }

    private void ok(String t, String type, Map<String, Object> data) throws Exception {
        rec(t, type, "2025-03-02", data).andExpect(status().isOk());
    }

    private void bad(String t, String type, Map<String, Object> data) throws Exception {
        rec(t, type, "2025-03-02", data).andExpect(status().isBadRequest());
    }

    private static Map<String, Object> m(Object... kv) {
        Map<String, Object> r = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) r.put((String) kv[i], kv[i + 1]);
        return r;
    }

    @Test
    void notesAndAppointmentsAcceptEveryHub() throws Exception {
        String t = token();
        for (String h : NEW) {
            ok(t, "health_note", m("hub", h, "title", "A", "body", "B"));
            ok(t, "appointment", m("hub", h, "doctor", "Dr"));
        }
        ok(t, "health_note", m("hub", "pcos", "title", "A", "body", "B"));
        ok(t, "health_note", m("hub", "liver", "title", "A", "body", "B"));
        ok(t, "appointment", m("hub", "general", "doctor", "Dr"));
        bad(t, "health_note", m("hub", "general", "title", "A", "body", "B"));
        bad(t, "health_note", m("hub", "heart", "title", "A", "body", "B"));
        bad(t, "appointment", m("hub", "heart", "doctor", "Dr"));
    }

    @Test
    void checkInsAcceptCommonFieldsAndOwnSymptoms() throws Exception {
        String t = token();
        Map<String, List<String>> sample = Map.of(
                "thyroid", List.of("cold_sensitivity", "brain_fog"),
                "diabetes", List.of("thirst", "numbness_tingling"),
                "anaemia", List.of("pale_skin", "cold_hands_feet"),
                "bp", List.of("chest_discomfort", "nosebleed"),
                "migraine", List.of("aura", "light_sensitivity"));
        for (String h : NEW) {
            ok(t, "wellness_log", m("hub", h, "energy", 3, "sleepHours", 7.5, "sleepQuality", 4, "mood", "calm",
                    "steps", 4000, "exerciseMin", 20, "notes", "ok", "symptoms", sample.get(h)));
            ok(t, "wellness_log", m("hub", h));
            bad(t, "wellness_log", m("hub", h, "symptoms", List.of("cramps")));
            bad(t, "wellness_log", m("hub", h, "symptoms", List.of("fatigue", "fatigue")));
            bad(t, "wellness_log", m("hub", h, "symptoms", "fatigue"));
            bad(t, "wellness_log", m("hub", h, "mysteryField", 1));
            bad(t, "wellness_log", m("hub", h, "energy", 6));
        }
        // a symptom of another hub is rejected
        bad(t, "wellness_log", m("hub", "thyroid", "symptoms", List.of("aura")));
        bad(t, "wellness_log", m("hub", "migraine", "symptoms", List.of("thirst")));
    }

    @Test
    void readingsAreBounded() throws Exception {
        String t = token();
        ok(t, "wellness_log", m("hub", "diabetes", "glucose_mg_dl", 20));
        ok(t, "wellness_log", m("hub", "diabetes", "glucose_mg_dl", 105.5));
        ok(t, "wellness_log", m("hub", "diabetes", "glucose_mg_dl", 600));
        bad(t, "wellness_log", m("hub", "diabetes", "glucose_mg_dl", 19));
        bad(t, "wellness_log", m("hub", "diabetes", "glucose_mg_dl", 601));
        bad(t, "wellness_log", m("hub", "diabetes", "glucose_mg_dl", "100"));
        ok(t, "wellness_log", m("hub", "bp", "systolic", 60, "diastolic", 30));
        ok(t, "wellness_log", m("hub", "bp", "systolic", 260, "diastolic", 160));
        bad(t, "wellness_log", m("hub", "bp", "systolic", 59));
        bad(t, "wellness_log", m("hub", "bp", "systolic", 261));
        bad(t, "wellness_log", m("hub", "bp", "diastolic", 29));
        bad(t, "wellness_log", m("hub", "bp", "diastolic", 161));
        bad(t, "wellness_log", m("hub", "bp", "systolic", 120.5));
        ok(t, "wellness_log", m("hub", "migraine", "headache_level", 0));
        ok(t, "wellness_log", m("hub", "migraine", "headache_level", 10));
        bad(t, "wellness_log", m("hub", "migraine", "headache_level", 11));
        bad(t, "wellness_log", m("hub", "migraine", "headache_level", -1));
        bad(t, "wellness_log", m("hub", "migraine", "headache_level", 4.5));
        // a day shared by two hubs keeps both readings
        ok(t, "wellness_log", m("hub", "bp", "systolic", 120, "diastolic", 80, "glucose_mg_dl", 100));
    }

    @Test
    void pcosAndLiverBehaveAsBefore() throws Exception {
        String t = token();
        ok(t, "wellness_log", m("hub", "pcos", "energy", 3, "acne", 2, "hairFall", 1, "skin", 1, "bloating", 3, "extra", "ignored"));
        ok(t, "wellness_log", m("hub", "liver", "energy", 3, "nutrition", Map.of("alcoholUnits", 0), "extra", "ignored"));
        ok(t, "wellness_log", m("energy", 3, "acne", 2));
        bad(t, "wellness_log", m("hub", "pcos", "energy", 0));
        bad(t, "wellness_log", m("hub", "liver", "acne", 4));
        bad(t, "wellness_log", m("energy", 6));
    }
}
