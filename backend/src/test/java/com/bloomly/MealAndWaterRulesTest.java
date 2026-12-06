package com.bloomly;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** Phase 5 validation: 'meal' records and the profile.waterReminders object. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class MealAndWaterRulesTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private String token() throws Exception {
        String email = "m" + UUID.randomUUID() + "@example.com";
        String res = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "T", "email", email, "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("token").asText();
    }

    private MvcResult meal(String t, Map<String, Object> data) throws Exception {
        Map<String, Object> in = new HashMap<>();
        in.put("clientId", UUID.randomUUID().toString());
        in.put("date", "2025-03-02");
        in.put("data", data);
        return mvc.perform(post("/api/records/meal").header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(in))).andReturn();
    }

    private Map<String, Object> item(double servings, double kcal, double protein) {
        Map<String, Object> i = new LinkedHashMap<>();
        i.put("foodId", "dal-tadka");
        i.put("name", "Dal tadka");
        i.put("servings", servings);
        i.put("grams", 200 * servings);
        i.put("kcal", kcal);
        i.put("protein", protein);
        i.put("carbs", 24);
        i.put("fat", 5);
        i.put("fiber", 6);
        return i;
    }

    private Map<String, Object> validMeal() {
        Map<String, Object> d = new LinkedHashMap<>();
        d.put("mealType", "lunch");
        d.put("name", "Dal tadka");
        d.put("items", new ArrayList<>(List.of(item(1, 180, 9))));
        d.put("kcal", 180);
        d.put("protein", 9);
        d.put("carbs", 24);
        d.put("fat", 5);
        d.put("fiber", 6);
        d.put("source", "database");
        d.put("time", "13:30");
        d.put("notes", "yum");
        return d;
    }

    private void okMeal(String t, Map<String, Object> d) throws Exception {
        MvcResult r = meal(t, d);
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
    }

    private void badMeal(String t, Map<String, Object> d, String contains) throws Exception {
        MvcResult r = meal(t, d);
        assertEquals(400, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        assertTrue(r.getResponse().getContentAsString().contains(contains), r.getResponse().getContentAsString());
    }

    @Test
    void validMealsAndScannerPayloadPass() throws Exception {
        String t = token();
        okMeal(t, validMeal());
        // Scanner Confirm: source "scan", one item without foodId, scaled by servings.
        Map<String, Object> scan = new LinkedHashMap<>();
        scan.put("mealType", "lunch");
        scan.put("name", "Paneer wrap");
        Map<String, Object> it = new LinkedHashMap<>();
        it.put("name", "Paneer wrap");
        it.put("servings", 1.5);
        it.put("grams", 375);
        it.put("kcal", 480);
        it.put("protein", 24);
        it.put("carbs", 52);
        it.put("fat", 18);
        it.put("fiber", 4);
        scan.put("items", List.of(it));
        scan.put("kcal", 480);
        scan.put("protein", 24);
        scan.put("carbs", 52);
        scan.put("fat", 18);
        scan.put("fiber", 4);
        scan.put("source", "scan");
        okMeal(t, scan);
        // Older flat payload and an empty item list still validate.
        okMeal(t, new LinkedHashMap<>(Map.of("mealType", "snack", "name", "Apple", "kcal", 95)));
        Map<String, Object> empty = new LinkedHashMap<>(Map.of("mealType", "snack", "name", "Tea", "kcal", 40));
        empty.put("items", List.of());
        okMeal(t, empty);
    }

    @Test
    void mealTypeSourceTimeAndTextRules() throws Exception {
        String t = token();
        for (String bad : new String[]{"brunch", "Lunch", ""}) {
            Map<String, Object> d = validMeal();
            d.put("mealType", bad);
            badMeal(t, d, "mealType");
        }
        Map<String, Object> d = validMeal();
        d.remove("mealType");
        badMeal(t, d, "mealType");
        d = validMeal(); d.put("source", "photo"); badMeal(t, d, "source");
        d = validMeal(); d.put("time", "25:00"); badMeal(t, d, "time");
        d = validMeal(); d.put("time", "9:5"); badMeal(t, d, "time");
        d = validMeal(); d.put("name", ""); badMeal(t, d, "name");
        d = validMeal(); d.put("name", "x".repeat(121)); badMeal(t, d, "name");
        okMeal(t, withName("x".repeat(120)));
        d = validMeal(); d.put("notes", "n".repeat(1001)); badMeal(t, d, "notes");
        d = validMeal(); d.put("photo", "data:image/png;base64,AAAA"); badMeal(t, d, "photo");
    }

    private Map<String, Object> withName(String n) {
        Map<String, Object> d = validMeal();
        d.put("name", n);
        return d;
    }

    @Test
    void itemCountAndRanges() throws Exception {
        String t = token();
        Map<String, Object> d = validMeal();
        List<Object> items = new ArrayList<>();
        for (int i = 0; i < 30; i++) items.add(item(1, 10, 0));
        d.put("items", items);
        d.put("kcal", 300);
        d.put("protein", 0); d.put("carbs", 720); d.put("fat", 150); d.put("fiber", 180);
        okMeal(t, d);
        items.add(item(1, 10, 0));
        badMeal(t, d, "items");

        for (double s : new double[]{0.2, 0, -1, 20.5, 100}) {
            Map<String, Object> m = validMeal();
            m.put("items", List.of(item(s, 180, 9)));
            badMeal(t, m, "servings");
        }
        for (double s : new double[]{0.25, 20}) {
            Map<String, Object> m = validMeal();
            m.put("items", List.of(item(s, 180, 9)));
            okMeal(t, m);
        }
        Map<String, Object> m = validMeal();
        m.put("kcal", -1); badMeal(t, m, "kcal");
        m = validMeal(); m.put("kcal", 20001); badMeal(t, m, "kcal");
        m = validMeal(); m.remove("kcal"); badMeal(t, m, "kcal");
        m = validMeal(); m.put("protein", -2); badMeal(t, m, "protein");
        m = validMeal(); m.put("fiber", "lots"); badMeal(t, m, "fiber");
        Map<String, Object> bigItem = item(1, 5001, 9);
        m = validMeal(); m.put("items", List.of(bigItem)); badMeal(t, m, "kcal");
        Map<String, Object> noName = item(1, 180, 9);
        noName.remove("name");
        m = validMeal(); m.put("items", List.of(noName)); badMeal(t, m, "name");
        Map<String, Object> badId = item(1, 180, 9);
        badId.put("foodId", "Bad Id!");
        m = validMeal(); m.put("items", List.of(badId)); badMeal(t, m, "foodId");
        m = validMeal(); m.put("items", "nope"); badMeal(t, m, "items");
        m = validMeal(); m.put("items", List.of("x")); badMeal(t, m, "items");
    }

    @Test
    void totalsMustMatchTheItems() throws Exception {
        String t = token();
        Map<String, Object> d = validMeal();
        d.put("kcal", 181); // within the rounding tolerance
        okMeal(t, d);
        d = validMeal();
        d.put("kcal", 400);
        badMeal(t, d, "kcal must equal the sum");
        d = validMeal();
        d.put("protein", 30);
        badMeal(t, d, "protein must equal the sum");
    }

    // ---- profile.waterReminders ----

    private MvcResult patchProfile(String t, Map<String, Object> profile) throws Exception {
        return mvc.perform(patch("/api/me/profile").header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(profile))).andReturn();
    }

    private Map<String, Object> reminders(Object enabled, Object every, Object from, Object to) {
        Map<String, Object> r = new LinkedHashMap<>();
        if (enabled != null) r.put("enabled", enabled);
        if (every != null) r.put("everyMin", every);
        if (from != null) r.put("from", from);
        if (to != null) r.put("to", to);
        return r;
    }

    private void badReminders(String t, Object wr, String field) throws Exception {
        Map<String, Object> p = new HashMap<>();
        p.put("waterReminders", wr);
        MvcResult r = patchProfile(t, p);
        assertEquals(400, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        assertTrue(json.readTree(r.getResponse().getContentAsString()).get("error").asText().contains(field),
                r.getResponse().getContentAsString());
    }

    @Test
    void waterRemindersValidObjectIsStoredAndNullRemovesIt() throws Exception {
        String t = token();
        MvcResult r = patchProfile(t, Map.of("waterReminders", reminders(true, 90, "08:00", "21:30")));
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        JsonNode wr = json.readTree(r.getResponse().getContentAsString()).path("profile").path("waterReminders");
        if (wr.isMissingNode()) wr = json.readTree(r.getResponse().getContentAsString()).path("waterReminders");
        assertEquals(90, wr.path("everyMin").asInt());
        assertEquals("21:30", wr.path("to").asText());
        // boundaries
        assertEquals(200, patchProfile(t, Map.of("waterReminders", reminders(false, 30, "00:00", "23:59"))).getResponse().getStatus());
        assertEquals(200, patchProfile(t, Map.of("waterReminders", reminders(true, 240, "06:00", "22:00"))).getResponse().getStatus());
        // null removes
        Map<String, Object> remove = new HashMap<>();
        remove.put("waterReminders", null);
        r = patchProfile(t, remove);
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        assertFalse(r.getResponse().getContentAsString().contains("everyMin"), r.getResponse().getContentAsString());
        // goal range, next to it
        assertEquals(400, patchProfile(t, Map.of("waterGoalMl", 499)).getResponse().getStatus());
        assertEquals(400, patchProfile(t, Map.of("waterGoalMl", 6001)).getResponse().getStatus());
        assertEquals(200, patchProfile(t, Map.of("waterGoalMl", 6000)).getResponse().getStatus());
    }

    @Test
    void waterRemindersEachFieldOutOfRangeIsRejectedByName() throws Exception {
        String t = token();
        badReminders(t, reminders("yes", 60, "08:00", "20:00"), "enabled");
        badReminders(t, reminders(null, 60, "08:00", "20:00"), "enabled");
        badReminders(t, reminders(true, 29, "08:00", "20:00"), "everyMin");
        badReminders(t, reminders(true, 241, "08:00", "20:00"), "everyMin");
        badReminders(t, reminders(true, 60.5, "08:00", "20:00"), "everyMin");
        badReminders(t, reminders(true, null, "08:00", "20:00"), "everyMin");
        badReminders(t, reminders(true, 60, "8am", "20:00"), "from");
        badReminders(t, reminders(true, 60, null, "20:00"), "from");
        badReminders(t, reminders(true, 60, "08:00", "24:00"), "to");
        badReminders(t, reminders(true, 60, "08:00", null), "to");
        badReminders(t, "daily", "waterReminders");
    }
}
