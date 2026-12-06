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

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.hamcrest.Matchers.containsString;

/** Phase 6 record types (mood, journal, sleep, steps, activity, voice) and the new profile keys. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class WellbeingRecordsTest {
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

    @Test
    void moodLog() throws Exception {
        ok("mood_log", m("mood", "happy"));
        ok("mood_log", m("mood", "tired", "intensity", 5, "time", "07:30", "tags", List.of("work", "low-sleep_1"), "note", "x", "source", "voice"));
        bad("mood_log", m(), "mood");
        bad("mood_log", m("mood", "meh"), "mood");
        bad("mood_log", m("mood", "sad", "intensity", 6), "intensity");
        bad("mood_log", m("mood", "sad", "intensity", 2.5), "intensity");
        bad("mood_log", m("mood", "sad", "time", "7:30"), "time");
        bad("mood_log", m("mood", "sad", "tags", List.of("Work")), "tags");
        bad("mood_log", m("mood", "sad", "tags", List.of("a", "a")), "tags");
        bad("mood_log", m("mood", "sad", "tags", List.of("a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m")), "tags");
        bad("mood_log", m("mood", "sad", "note", "x".repeat(2001)), "note");
        bad("mood_log", m("mood", "sad", "source", "robot"), "source");
        rec("mood_log", null, m("mood", "sad")).andExpect(status().isBadRequest());
    }

    @Test
    void journalEntry() throws Exception {
        ok("journal_entry", m("kind", "journal", "text", "Dear diary"));
        ok("journal_entry", m("kind", "gratitude", "items", List.of("tea", "sun")));
        bad("journal_entry", m("kind", "diary", "text", "x"), "kind");
        bad("journal_entry", m("kind", "journal", "text", "   "), "text");
        bad("journal_entry", m("kind", "journal", "text", "x".repeat(10001)), "text");
        bad("journal_entry", m("kind", "journal", "text", "x", "title", "t".repeat(121)), "title");
        bad("journal_entry", m("kind", "gratitude"), "items");
        bad("journal_entry", m("kind", "gratitude", "items", List.of()), "items");
        bad("journal_entry", m("kind", "gratitude", "items", List.of("a", "b", "c", "d", "e", "f")), "items");
        bad("journal_entry", m("kind", "gratitude", "items", List.of(" ")), "items");
        bad("journal_entry", m("kind", "gratitude", "items", List.of("x".repeat(201))), "items");
    }

    @Test
    void sleepLog() throws Exception {
        ok("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30", "durationMin", 480, "quality", 4, "morningEnergy", 3, "awakenings", 0));
        ok("sleep_log", m("bedTime", "00:15", "wakeTime", "07:00", "durationMin", 405));
        bad("sleep_log", m("wakeTime", "06:30", "durationMin", 480), "bedTime");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "6:30", "durationMin", 480), "wakeTime");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30", "durationMin", 470), "durationMin");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30"), "durationMin");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "22:30", "durationMin", 0), "wakeTime");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30", "durationMin", 480, "quality", 0), "quality");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30", "durationMin", 480, "morningEnergy", 6), "morningEnergy");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30", "durationMin", 480, "awakenings", 21), "awakenings");
        bad("sleep_log", m("bedTime", "22:30", "wakeTime", "06:30", "durationMin", 480, "notes", "n".repeat(1001)), "notes");
    }

    @Test
    void stepsLog() throws Exception {
        ok("steps_log", m("steps", 0));
        ok("steps_log", m("steps", 100000, "distanceKm", 7.5, "source", "device"));
        bad("steps_log", m(), "steps");
        bad("steps_log", m("steps", 100001), "steps");
        bad("steps_log", m("steps", 10.5), "steps");
        bad("steps_log", m("steps", 100, "distanceKm", 201), "distanceKm");
        bad("steps_log", m("steps", 100, "source", "gps"), "source");
    }

    @Test
    void activityLog() throws Exception {
        ok("activity_log", m("category", "yoga", "name", "Morning flow", "durationMin", 20));
        ok("activity_log", m("category", "walking", "name", "Walk", "durationMin", 30, "intensity", "light", "time", "18:00",
                "distanceKm", 2.5, "kcal", 120, "routineId", "gentle-walk-1", "notes", "ok"));
        bad("activity_log", m("category", "swim", "name", "x", "durationMin", 5), "category");
        bad("activity_log", m("category", "yoga", "name", "  ", "durationMin", 5), "name");
        bad("activity_log", m("category", "yoga", "name", "n".repeat(121), "durationMin", 5), "name");
        bad("activity_log", m("category", "yoga", "name", "x", "durationMin", 0), "durationMin");
        bad("activity_log", m("category", "yoga", "name", "x", "durationMin", 601), "durationMin");
        bad("activity_log", m("category", "yoga", "name", "x", "durationMin", 5, "intensity", "extreme"), "intensity");
        bad("activity_log", m("category", "yoga", "name", "x", "durationMin", 5, "kcal", 3001), "kcal");
        bad("activity_log", m("category", "yoga", "name", "x", "durationMin", 5, "routineId", "Bad Id"), "routineId");
        bad("activity_log", m("category", "yoga", "name", "x", "durationMin", 5, "distanceKm", -1), "distanceKm");
    }

    @Test
    void voiceEntry() throws Exception {
        ok("voice_entry", m("transcript", "I felt fine today"));
        ok("voice_entry", m("transcript", "hi", "time", "21:00", "durationSec", 42, "moods", List.of("calm", "tired"),
                "symptoms", List.of("cramps", "insomnia"), "sleep", "poor", "tags", List.of("day"),
                "audioFileId", UUID.randomUUID().toString(), "language", "en-US", "edited", true));
        bad("voice_entry", m(), "transcript");
        bad("voice_entry", m("transcript", "  "), "transcript");
        bad("voice_entry", m("transcript", "x".repeat(20001)), "transcript");
        bad("voice_entry", m("transcript", "x", "moods", List.of("grumpy")), "moods");
        bad("voice_entry", m("transcript", "x", "moods", List.of("sad", "sad")), "moods");
        bad("voice_entry", m("transcript", "x", "moods", List.of("sad", "happy", "calm", "okay", "tired", "excited")), "moods");
        bad("voice_entry", m("transcript", "x", "symptoms", List.of("sneezing")), "symptoms");
        bad("voice_entry", m("transcript", "x", "sleep", "great"), "sleep");
        bad("voice_entry", m("transcript", "x", "audioFileId", "nope"), "audioFileId");
        bad("voice_entry", m("transcript", "x", "language", "english!"), "language");
        bad("voice_entry", m("transcript", "x", "durationSec", 3601), "durationSec");
        bad("voice_entry", m("transcript", "x", "edited", "yes"), "edited");
        bad("voice_entry", m("transcript", "x", "tags", List.of("Bad Tag")), "tags");
    }

    private ResultActions patchProfile(Map<String, Object> body) throws Exception {
        return mvc.perform(patch("/api/me/profile").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    @Test
    void profileKeys() throws Exception {
        patchProfile(m("sleepGoalMin", 480, "bedtimeReminder", m("enabled", true, "time", "22:00", "minutesBefore", 30),
                "activityGoals", m("stepsPerDay", 8000, "activeMinPerWeek", 150, "workoutsPerWeek", 3)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.profile.sleepGoalMin").value(480))
                .andExpect(jsonPath("$.profile.bedtimeReminder.time").value("22:00"))
                .andExpect(jsonPath("$.profile.activityGoals.stepsPerDay").value(8000));
        patchProfile(m("sleepGoalMin", 239)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("sleepGoalMin")));
        patchProfile(m("sleepGoalMin", 721)).andExpect(status().isBadRequest());
        patchProfile(m("bedtimeReminder", m("enabled", true, "time", "25:00", "minutesBefore", 30))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("time")));
        patchProfile(m("bedtimeReminder", m("enabled", true, "time", "22:00", "minutesBefore", 121))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("minutesBefore")));
        patchProfile(m("bedtimeReminder", m("enabled", "yes", "time", "22:00", "minutesBefore", 5))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("enabled")));
        patchProfile(m("bedtimeReminder", m("enabled", true, "time", "22:00"))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("minutesBefore")));
        patchProfile(m("activityGoals", m("stepsPerDay", 999, "activeMinPerWeek", 150, "workoutsPerWeek", 3))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("stepsPerDay")));
        patchProfile(m("activityGoals", m("stepsPerDay", 8000, "activeMinPerWeek", 29, "workoutsPerWeek", 3))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("activeMinPerWeek")));
        patchProfile(m("activityGoals", m("stepsPerDay", 8000, "activeMinPerWeek", 150, "workoutsPerWeek", 22))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error", containsString("workoutsPerWeek")));
        patchProfile(m("sleepGoalMin", null, "bedtimeReminder", null, "activityGoals", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.profile.sleepGoalMin").doesNotExist())
                .andExpect(jsonPath("$.profile.bedtimeReminder").doesNotExist())
                .andExpect(jsonPath("$.profile.activityGoals").doesNotExist());
    }
}
