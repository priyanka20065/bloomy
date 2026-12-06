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

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Phase 4B record validation: wellness_log, weight_log, lab_result, health_note, appointment. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class WellnessRecordsTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private String token() throws Exception {
        String email = "p" + UUID.randomUUID() + "@example.com";
        String res = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "T", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("token").asText();
    }

    private ResultActions rec(String t, String type, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> in = new java.util.HashMap<>();
        in.put("clientId", UUID.randomUUID().toString());
        if (date != null) in.put("date", date);
        in.put("data", data);
        return mvc.perform(post("/api/records/" + type).header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(in)));
    }

    private void bad(String t, String type, String date, Map<String, Object> data) throws Exception {
        rec(t, type, date, data).andExpect(status().isBadRequest());
    }

    private void ok(String t, String type, String date, Map<String, Object> data) throws Exception {
        rec(t, type, date, data).andExpect(status().isOk());
    }

    @Test
    void wellnessLogRanges() throws Exception {
        String t = token();
        ok(t, "wellness_log", "2025-03-02", Map.of("energy", 3, "sleepHours", 7.5, "sleepQuality", 4, "mood", "calm",
                "acne", 2, "skin", 1, "bloating", 3, "exerciseMin", 45, "steps", 8000,
                "nutrition", Map.of("veg", 4, "sugaryDrinks", 1, "friedMeals", 0, "alcoholUnits", 0)));
        ok(t, "wellness_log", "2025-03-03", Map.of());
        bad(t, "wellness_log", null, Map.of("energy", 3));
        bad(t, "wellness_log", "2025-03-02", Map.of("energy", 0));
        bad(t, "wellness_log", "2025-03-02", Map.of("energy", 6));
        bad(t, "wellness_log", "2025-03-02", Map.of("energy", 2.5));
        bad(t, "wellness_log", "2025-03-02", Map.of("energy", "3"));
        bad(t, "wellness_log", "2025-03-02", Map.of("sleepHours", 24.5));
        bad(t, "wellness_log", "2025-03-02", Map.of("sleepHours", -1));
        bad(t, "wellness_log", "2025-03-02", Map.of("acne", 4));
        bad(t, "wellness_log", "2025-03-02", Map.of("hairFall", -1));
        bad(t, "wellness_log", "2025-03-02", Map.of("exerciseMin", 601));
        bad(t, "wellness_log", "2025-03-02", Map.of("steps", 100001));
        bad(t, "wellness_log", "2025-03-02", Map.of("mood", "Not An Id!"));
        bad(t, "wellness_log", "2025-03-02", Map.of("nutrition", "lots"));
        bad(t, "wellness_log", "2025-03-02", Map.of("nutrition", Map.of("veg", 21)));
        bad(t, "wellness_log", "2025-03-02", Map.of("nutrition", Map.of("friedMeals", 11)));
        bad(t, "wellness_log", "2025-03-02", Map.of("nutrition", Map.of("alcoholUnits", 51)));
        bad(t, "wellness_log", "2025-03-02", Map.of("notes", "x".repeat(2001)));
        ok(t, "wellness_log", "2025-03-04", Map.of("notes", "x".repeat(2000), "steps", 100000, "exerciseMin", 600));
    }

    @Test
    void weightLog() throws Exception {
        String t = token();
        ok(t, "weight_log", "2025-03-02", Map.of("kg", 62.4));
        ok(t, "weight_log", "2025-03-03", Map.of("kg", 20));
        bad(t, "weight_log", "2025-03-02", Map.of("kg", 19.9));
        bad(t, "weight_log", "2025-03-02", Map.of("kg", 401));
        bad(t, "weight_log", "2025-03-02", Map.of());
        bad(t, "weight_log", "2025-03-02", Map.of("kg", "60"));
        bad(t, "weight_log", null, Map.of("kg", 60));
    }

    @Test
    void labResult() throws Exception {
        String t = token();
        ok(t, "lab_result", "2025-03-02", Map.of("test", "alt", "value", 31, "unit", "U/L", "labName", "City Lab", "notes", "fasting"));
        ok(t, "lab_result", "2025-03-02", Map.of("test", "fibroscan_kpa", "value", 5.4, "unit", "kPa"));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "cholesterol", "value", 5, "unit", "x"));
        bad(t, "lab_result", "2025-03-02", Map.of("value", 5, "unit", "x"));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "alt", "unit", "U/L"));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "alt", "value", "high", "unit", "U/L"));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "alt", "value", -1, "unit", "U/L"));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "alt", "value", 5));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "alt", "value", 5, "unit", "x".repeat(21)));
        bad(t, "lab_result", "2025-03-02", Map.of("test", "alt", "value", 5, "unit", "U/L", "notes", "x".repeat(1001)));
        bad(t, "lab_result", null, Map.of("test", "alt", "value", 5, "unit", "U/L"));
    }

    @Test
    void healthNote() throws Exception {
        String t = token();
        ok(t, "health_note", "2025-03-02", Map.of("hub", "pcos", "title", "Ask about diet", "body", "Remember to ask."));
        ok(t, "health_note", "2025-03-02", Map.of("hub", "liver", "title", "t".repeat(120), "body", "b".repeat(5000)));
        bad(t, "health_note", "2025-03-02", Map.of("hub", "general", "title", "t", "body", "b"));
        bad(t, "health_note", "2025-03-02", Map.of("title", "t", "body", "b"));
        bad(t, "health_note", "2025-03-02", Map.of("hub", "pcos", "body", "b"));
        bad(t, "health_note", "2025-03-02", Map.of("hub", "pcos", "title", "t"));
        bad(t, "health_note", "2025-03-02", Map.of("hub", "pcos", "title", "t".repeat(121), "body", "b"));
        bad(t, "health_note", "2025-03-02", Map.of("hub", "pcos", "title", "t", "body", "b".repeat(5001)));
    }

    @Test
    void appointment() throws Exception {
        String t = token();
        ok(t, "appointment", "2025-06-02", Map.of("doctor", "Dr. Rao", "reason", "Review", "time", "09:30", "place", "Clinic", "hub", "liver", "done", false));
        ok(t, "appointment", "2025-06-02", Map.of("doctor", "Dr. Rao"));
        bad(t, "appointment", "2025-06-02", Map.of("reason", "x"));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", " "));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d", "time", "9:30"));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d", "time", "24:00"));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d", "hub", "heart"));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d", "done", "yes"));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d".repeat(121)));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d", "place", "p".repeat(201)));
        bad(t, "appointment", "2025-06-02", Map.of("doctor", "d", "reason", "r".repeat(501)));
        bad(t, "appointment", null, Map.of("doctor", "d"));
    }

    @Test
    void updateIsValidatedAndUnknownTypesPass() throws Exception {
        String t = token();
        String res = rec(t, "weight_log", "2025-03-02", Map.of("kg", 60)).andReturn().getResponse().getContentAsString();
        String id = json.readTree(res).get("id").asText();
        mvc.perform(put("/api/records/weight_log/" + id).header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("date", "2025-03-02", "data", Map.of("kg", 1)))))
                .andExpect(status().isBadRequest());
        ok(t, "something_else", "2025-03-02", Map.of("kg", 1));
    }
}
