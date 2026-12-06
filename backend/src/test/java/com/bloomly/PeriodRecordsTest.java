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

/** Period Tracker record validation: 'period' and 'cycle_log'. Other types stay unchecked. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class PeriodRecordsTest {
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

    @Test
    void validPeriodAndCycleLogAreAccepted() throws Exception {
        String t = token();
        rec(t, "period", "2025-03-01", Map.of("start", "2025-03-01")).andExpect(status().isOk());
        rec(t, "period", "2025-04-01", Map.of("start", "2025-04-01", "end", "2025-04-05")).andExpect(status().isOk());
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "heavy", "symptoms", List.of("cramps", "acne"),
                "other", "sore knees", "notes", "rest day", "mood", "calm")).andExpect(status().isOk());
        rec(t, "cycle_log", "2025-03-03", Map.of("flow", "none")).andExpect(status().isOk());
    }

    @Test
    void periodRejectsBadDates() throws Exception {
        String t = token();
        rec(t, "period", "2025-03-01", Map.of()).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("period data.start is required (YYYY-MM-DD)"));
        rec(t, "period", "2025-03-01", Map.of("start", "03/01/2025")).andExpect(status().isBadRequest());
        rec(t, "period", "2025-03-01", Map.of("start", "2025-02-30")).andExpect(status().isBadRequest());
        rec(t, "period", "2025-03-05", Map.of("start", "2025-03-05", "end", "2025-03-04")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("period data.end must not be before data.start"));
        rec(t, "period", "2025-03-01", Map.of("start", "2025-03-01", "end", "2025-03-16")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("A period can span at most 15 days"));
        rec(t, "period", "2025-03-01", Map.of("start", "2025-03-01", "end", "2025-03-15")).andExpect(status().isOk());
        rec(t, "period", "2025-03-02", Map.of("start", "2025-03-01")).andExpect(status().isBadRequest());
    }

    @Test
    void cycleLogRejectsBadFlowSymptomsAndText() throws Exception {
        String t = token();
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "gushing")).andExpect(status().isBadRequest());
        rec(t, "cycle_log", "2025-03-02", Map.of("symptoms", List.of())).andExpect(status().isBadRequest());
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "light", "symptoms", List.of("telepathy"))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Unknown symptom 'telepathy'"));
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "light", "symptoms", "cramps")).andExpect(status().isBadRequest());
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "light", "notes", "x".repeat(2001))).andExpect(status().isBadRequest());
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "light", "notes", "x".repeat(2000))).andExpect(status().isOk());
        rec(t, "cycle_log", null, Map.of("flow", "light")).andExpect(status().isBadRequest());
        List<String> many = java.util.Collections.nCopies(21, "cramps");
        rec(t, "cycle_log", "2025-03-02", Map.of("flow", "light", "symptoms", many)).andExpect(status().isBadRequest());
    }

    @Test
    void updateAndSyncAreValidatedToo() throws Exception {
        String t = token();
        String res = rec(t, "period", "2025-03-01", Map.of("start", "2025-03-01")).andReturn().getResponse().getContentAsString();
        String id = json.readTree(res).get("id").asText();
        mvc.perform(put("/api/records/period/" + id).header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("date", "2025-03-01", "data", Map.of("start", "nope")))))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/records/period/" + id).header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("date", "2025-03-01", "data", Map.of("start", "2025-03-01", "end", "2025-03-05")))))
                .andExpect(status().isOk());
        mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + t).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("items", List.of(Map.of("type", "cycle_log",
                                "clientId", UUID.randomUUID().toString(), "date", "2025-03-02", "data", Map.of("flow", "huge")))))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void unknownTypesAreUnchanged() throws Exception {
        String t = token();
        rec(t, "symptom", "2025-03-02", Map.of("selected", List.of("anything", "goes"))).andExpect(status().isOk());
        rec(t, "mood_note", null, Map.of("whatever", 1)).andExpect(status().isOk());
    }
}

