package com.bloomly;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Phase 7 record types (note, task, habit, habit_log) and the new appointment fields. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class LifeRecordsTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    String token;

    @BeforeEach
    void register() throws Exception {
        String r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "T", "email", "u" + UUID.randomUUID() + "@example.com", "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        token = json.readTree(r).get("token").asText();
    }

    static Map<String, Object> m(Object... kv) {
        Map<String, Object> d = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) d.put((String) kv[i], kv[i + 1]);
        return d;
    }

    ResultActions rec(String type, String date, Map<String, Object> data) throws Exception {
        Map<String, Object> body = new HashMap<>();
        if (date != null) body.put("date", date);
        body.put("data", data);
        return mvc.perform(post("/api/records/" + type).header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    void ok(String type, Map<String, Object> data) throws Exception {
        rec(type, "2025-03-10", data).andExpect(status().isOk());
    }

    void bad(String type, Map<String, Object> data, String field) throws Exception {
        rec(type, "2025-03-10", data).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString(field)));
    }

    static List<String> many(int n) {
        List<String> l = new ArrayList<>();
        for (int i = 0; i < n; i++) l.add("t" + i);
        return l;
    }

    static List<Object> items(int n) {
        List<Object> l = new ArrayList<>();
        for (int i = 0; i < n; i++) l.add(m("text", "x" + i));
        return l;
    }

    @Test
    void note() throws Exception {
        String f1 = UUID.randomUUID().toString();
        ok("note", m("kind", "text", "title", "Hi", "body", "Body", "color", "sage", "pinned", true, "archived", false,
                "tags", List.of("a", "b-1"), "attachments", List.of(f1), "items", List.of(m("text", "milk", "done", true))));
        ok("note", m("kind", "text", "body", "just text"));
        rec("note", null, m("kind", "checklist", "items", List.of(m("text", "a")))).andExpect(status().isOk());
        bad("note", m(), "kind");
        bad("note", m("kind", "memo", "title", "x"), "kind");
        rec("note", "2025-03-10", m("kind", "text", "title", "  ", "body", "")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("note needs a title, some text or a checklist item"));
        bad("note", m("kind", "text", "title", "t".repeat(121)), "title");
        bad("note", m("kind", "text", "body", "b".repeat(20001)), "body");
        bad("note", m("kind", "checklist", "items", items(101)), "items");
        bad("note", m("kind", "checklist", "items", List.of(m("done", true))), "text");
        bad("note", m("kind", "checklist", "items", List.of(m("text", "x".repeat(201)))), "text");
        bad("note", m("kind", "checklist", "items", List.of(m("text", "a", "done", "yes"))), "done");
        bad("note", m("kind", "text", "title", "x", "color", "red"), "color");
        bad("note", m("kind", "text", "title", "x", "pinned", "yes"), "pinned");
        bad("note", m("kind", "text", "title", "x", "archived", 1), "archived");
        bad("note", m("kind", "text", "title", "x", "tags", List.of("Bad")), "tags");
        bad("note", m("kind", "text", "title", "x", "attachments", List.of("nope")), "attachments");
        bad("note", m("kind", "text", "title", "x", "attachments", List.of(f1, f1)), "attachments");
        List<String> eleven = new ArrayList<>();
        for (int i = 0; i < 11; i++) eleven.add(UUID.randomUUID().toString());
        bad("note", m("kind", "text", "title", "x", "attachments", eleven), "attachments");
    }

    @Test
    void task() throws Exception {
        ok("task", m("title", "Buy milk", "notes", "n", "done", true, "doneOn", "2025-03-10", "dueTime", "09:30", "priority", "high",
                "category", "self_care", "energy", "low", "repeat", "weekly", "subtasks", List.of(m("text", "a", "done", false)),
                "timesDone", 3, "lastDoneOn", "2025-03-03"));
        rec("task", null, m("title", "Someday")).andExpect(status().isOk());
        rec("task", null, m("title", "Someday", "repeat", "none")).andExpect(status().isOk());
        bad("task", m(), "title");
        bad("task", m("title", "   "), "title");
        bad("task", m("title", "t".repeat(201)), "title");
        bad("task", m("title", "t", "notes", "n".repeat(2001)), "notes");
        bad("task", m("title", "t", "done", "no"), "done");
        bad("task", m("title", "t", "doneOn", "2025-13-40"), "doneOn");
        bad("task", m("title", "t", "dueTime", "9:30"), "dueTime");
        bad("task", m("title", "t", "priority", "urgent"), "priority");
        bad("task", m("title", "t", "category", "fun"), "category");
        bad("task", m("title", "t", "energy", "huge"), "energy");
        bad("task", m("title", "t", "repeat", "hourly"), "repeat");
        bad("task", m("title", "t", "subtasks", items(31)), "subtasks");
        bad("task", m("title", "t", "subtasks", List.of(m("text", ""))), "text");
        bad("task", m("title", "t", "timesDone", 100001), "timesDone");
        bad("task", m("title", "t", "timesDone", 1.5), "timesDone");
        bad("task", m("title", "t", "lastDoneOn", "yesterday"), "lastDoneOn");
        rec("task", null, m("title", "t", "dueTime", "09:00")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("dueTime needs a due date"));
        rec("task", null, m("title", "t", "repeat", "daily")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("repeat needs a due date"));
    }

    @Test
    void taskPutWithoutDateClearsDueDate() throws Exception {
        String r = rec("task", "2025-03-10", m("title", "t", "dueTime", "09:00", "repeat", "daily")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(r).get("id").asText();
        mvc.perform(put("/api/records/task/" + id).header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("data", m("title", "t")))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.date").value(nullValue()));
        mvc.perform(put("/api/records/task/" + id).header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("data", m("title", "t", "dueTime", "09:00")))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("dueTime")));
        mvc.perform(put("/api/records/task/" + id).header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("data", m("title", "t", "repeat", "weekly")))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("repeat")));
    }

    @Test
    void habit() throws Exception {
        ok("habit", m("name", "Water", "plant", "tulip", "days", List.of(0, 3, 6), "target", 8, "unit", "glasses",
                "reminderTime", "08:00", "archived", false, "why", "feel good"));
        ok("habit", m("name", "Walk", "plant", "cactus"));
        rec("habit", null, m("name", "Walk", "plant", "rose")).andExpect(status().isOk());
        bad("habit", m("plant", "rose"), "name");
        bad("habit", m("name", "n".repeat(61), "plant", "rose"), "name");
        bad("habit", m("name", "x"), "plant");
        bad("habit", m("name", "x", "plant", "oak"), "plant");
        bad("habit", m("name", "x", "plant", "rose", "days", List.of()), "days");
        bad("habit", m("name", "x", "plant", "rose", "days", List.of(7)), "days");
        bad("habit", m("name", "x", "plant", "rose", "days", List.of(1, 1)), "days");
        bad("habit", m("name", "x", "plant", "rose", "days", List.of(1.5)), "days");
        bad("habit", m("name", "x", "plant", "rose", "days", List.of(0, 1, 2, 3, 4, 5, 6, 0)), "days");
        bad("habit", m("name", "x", "plant", "rose", "target", 0), "target");
        bad("habit", m("name", "x", "plant", "rose", "target", 21), "target");
        bad("habit", m("name", "x", "plant", "rose", "unit", "u".repeat(21)), "unit");
        bad("habit", m("name", "x", "plant", "rose", "reminderTime", "8am"), "reminderTime");
        bad("habit", m("name", "x", "plant", "rose", "archived", "no"), "archived");
        bad("habit", m("name", "x", "plant", "rose", "why", "w".repeat(201)), "why");
    }

    @Test
    void habitLog() throws Exception {
        String h = UUID.randomUUID().toString();
        ok("habit_log", m("habitId", h, "count", 0));
        ok("habit_log", m("habitId", h, "count", 20, "note", "n"));
        rec("habit_log", null, m("habitId", h, "count", 1)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("date")));
        bad("habit_log", m("count", 1), "habitId");
        bad("habit_log", m("habitId", "abc", "count", 1), "habitId");
        bad("habit_log", m("habitId", h), "count");
        bad("habit_log", m("habitId", h, "count", 21), "count");
        bad("habit_log", m("habitId", h, "count", -1), "count");
        bad("habit_log", m("habitId", h, "count", 1.5), "count");
        bad("habit_log", m("habitId", h, "count", 1, "note", "n".repeat(301)), "note");
    }

    @Test
    void appointment() throws Exception {
        ok("appointment", m("doctor", "Dr. Old", "time", "10:00", "place", "p", "reason", "r", "hub", "general", "done", false));
        ok("appointment", m("doctor", "Dr. New", "kind", "lab_test", "durationMin", 30, "remindBefore", 60,
                "questions", List.of("Why?", "How?"), "notes", "bring papers", "phone", "+1 (555) 123-4567"));
        bad("appointment", m("doctor", "d", "kind", "spa"), "kind");
        bad("appointment", m("doctor", "d", "durationMin", 4), "durationMin");
        bad("appointment", m("doctor", "d", "durationMin", 601), "durationMin");
        bad("appointment", m("doctor", "d", "durationMin", 10.5), "durationMin");
        bad("appointment", m("doctor", "d", "remindBefore", -1), "remindBefore");
        bad("appointment", m("doctor", "d", "remindBefore", 10081), "remindBefore");
        bad("appointment", m("doctor", "d", "questions", many(21)), "questions");
        bad("appointment", m("doctor", "d", "questions", List.of("")), "questions");
        bad("appointment", m("doctor", "d", "questions", List.of("q".repeat(201))), "questions");
        bad("appointment", m("doctor", "d", "notes", "n".repeat(2001)), "notes");
        bad("appointment", m("doctor", "d", "phone", "call me"), "phone");
        bad("appointment", m("doctor", "d", "phone", "12"), "phone");
    }

    @Test
    void syncAppliesSameRules() throws Exception {
        Map<String, Object> good = m("type", "task", "clientId", "life-" + UUID.randomUUID(), "date", "2025-03-10", "data", m("title", "ok", "dueTime", "10:00"));
        Map<String, Object> noDate = m("type", "task", "clientId", "life-" + UUID.randomUUID(), "data", m("title", "ok", "repeat", "daily"));
        mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("items", List.of(good)))))
                .andExpect(status().isOk());
        mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("items", List.of(noDate)))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("repeat")));
        Map<String, Object> badNote = m("type", "note", "clientId", "life-" + UUID.randomUUID(), "data", m("kind", "text"));
        mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("items", List.of(badNote)))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("note needs")));
    }
}
