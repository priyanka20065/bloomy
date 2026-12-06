package com.bloomly.web;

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

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Bunny profile validation (Requirement 13). Rejected PATCHes are not stored, so one user per test is safe. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class BunnyProfileRulesTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private static final List<String> IDS = List.of(
            "outfit:raincoat", "outfit:cozy pajamas", "outfit:star sweater",
            "bow:polka dot bow", "bow:daisy bow",
            "hat:party hat", "hat:sleep cap", "hat:sun hat", "hat:chef hat",
            "accessory:water bottle", "accessory:cozy blanket", "accessory:picnic basket",
            "background:beach", "background:moonlight", "background:rainbow", "background:picnic");
    private static final List<String> ITEM_KEYS =
            List.of("bunnyOutfit", "bunnyBow", "bunnyHat", "bunnyAccessory", "bunnyBackground");
    private static final List<String> COUNT_KEYS =
            List.of("bunnyActiveDays", "bunnyWaterGoalDays", "bunnyMealsLogged", "bunnyPeriodDaysLogged");

    record Session(String token) {}

    private String body(Object o) throws Exception {
        return json.writeValueAsString(o);
    }

    private JsonNode read(MvcResult r) throws Exception {
        return json.readTree(r.getResponse().getContentAsString());
    }

    private Session register() throws Exception {
        String email = "b" + UUID.randomUUID() + "@example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("name", "Test", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        return new Session(read(r).get("token").asText());
    }

    private MvcResult patchProfile(Session s, Object o) throws Exception {
        return mvc.perform(patch("/api/me/profile").header("Authorization", "Bearer " + s.token())
                .contentType(MediaType.APPLICATION_JSON).content(body(o))).andReturn();
    }

    private void assertPatch(Session s, Object o, int status, String errorContains) throws Exception {
        MvcResult r = patchProfile(s, o);
        assertEquals(status, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        assertTrue(read(r).get("error").asText().contains(errorContains), r.getResponse().getContentAsString());
    }

    private void assertOk(Session s, Object o) throws Exception {
        MvcResult r = patchProfile(s, o);
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
    }

    @Test
    void fullValidBunnyProfileIsAccepted() throws Exception {
        Session s = register();
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("bunnyName", "  Bloom  ");
        p.put("bunnyOutfit", "o".repeat(40));
        p.put("bunnyBow", "bow:daisy bow");
        p.put("bunnyHat", "hat:party hat");
        p.put("bunnyAccessory", "scarf");
        p.put("bunnyBackground", "background:moonlight");
        p.put("bunnyUnlocked", IDS);
        p.put("bunnyActiveDays", 0);
        p.put("bunnyWaterGoalDays", 100000);
        p.put("bunnyMealsLogged", 0);
        p.put("bunnyPeriodDaysLogged", 100000);
        p.put("bunnyLastActiveDay", "2025-06-01");
        p.put("bunnyCountedThrough", "2025-05-31");
        MvcResult r = patchProfile(s, p);
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        JsonNode saved = read(r).get("profile");
        assertEquals(16, saved.get("bunnyUnlocked").size());
        assertEquals(100000, saved.get("bunnyWaterGoalDays").asInt());
        assertEquals("2025-05-31", saved.get("bunnyCountedThrough").asText());
    }

    @Test
    void bunnyUnlockedRejections() throws Exception {
        Session s = register();
        assertPatch(s, Map.of("bunnyUnlocked", "hat:party hat"), 400, "bunnyUnlocked");
        assertPatch(s, Map.of("bunnyUnlocked", List.of(1)), 400, "bunnyUnlocked");
        assertPatch(s, Map.of("bunnyUnlocked", Collections.nCopies(101, "hat:party hat")), 400, "bunnyUnlocked");
        assertPatch(s, Map.of("bunnyUnlocked", List.of("hat:crown")), 400, "bunnyUnlocked");
        assertPatch(s, Map.of("bunnyUnlocked", List.of("hat:none")), 400, "bunnyUnlocked");
        // 100 entries is the limit and is accepted
        assertOk(s, Map.of("bunnyUnlocked", Collections.nCopies(100, "hat:party hat")));
    }

    @Test
    void itemKeysRejectLongStringsAndNumbers() throws Exception {
        Session s = register();
        for (String k : ITEM_KEYS) {
            assertPatch(s, Map.of(k, "x".repeat(41)), 400, k);
            assertPatch(s, Map.of(k, 7), 400, k);
        }
    }

    @Test
    void bunnyNameRules() throws Exception {
        Session s = register();
        assertPatch(s, Map.of("bunnyName", ""), 400, "bunnyName");
        assertPatch(s, Map.of("bunnyName", "   "), 400, "bunnyName");
        assertPatch(s, Map.of("bunnyName", "n".repeat(31)), 400, "bunnyName");
        assertPatch(s, Map.of("bunnyName", 5), 400, "bunnyName");
        assertOk(s, Map.of("bunnyName", "n".repeat(30)));
    }

    @Test
    void countAndDateKeysRejectBadValues() throws Exception {
        Session s = register();
        for (String k : COUNT_KEYS) {
            assertPatch(s, Map.of(k, -1), 400, k);
            assertPatch(s, Map.of(k, 100001), 400, k);
            assertPatch(s, Map.of(k, 2.5), 400, k);
            assertPatch(s, Map.of(k, "3"), 400, k);
        }
        assertPatch(s, Map.of("bunnyLastActiveDay", "yesterday"), 400, "bunnyLastActiveDay");
        assertPatch(s, Map.of("bunnyCountedThrough", "2025-13-01"), 400, "bunnyCountedThrough");
    }

    @Test
    void unknownKeysStillAcceptedAndBadKeyNamesStillRejected() throws Exception {
        Session s = register();
        assertOk(s, Map.of("bunny", "pink", "futureKey", Map.of("a", 1), "bunnyName", "Bloom"));
        assertPatch(s, Map.of("bad-key", 1), 400, "bad-key");
    }

    /** Payloads from frontend payloadForStep(2|9) plus the onboardingStep Onboarding.tsx adds. */
    @Test
    void onboardingStep2And9PayloadsAreAccepted() throws Exception {
        Session s = register();
        assertOk(s, Map.of("bunnyName", "Bloom", "onboardingStep", 3));
        for (String outfit : List.of("none", "bow", "flower crown", "hoodie")) {
            for (String accessory : List.of("none", "glasses", "scarf", "heart badge")) {
                for (String background : List.of("garden", "clouds", "night sky", "blossom")) {
                    assertOk(s, Map.of("bunnyOutfit", outfit, "bunnyAccessory", accessory,
                            "bunnyBackground", background, "onboardingStep", 10));
                }
            }
        }
    }

    @Test
    void unlockableIdsMatchTheCatalog() {
        assertEquals(16, BunnyItems.UNLOCKABLE_IDS.size());
        assertEquals(Set.copyOf(IDS), BunnyItems.UNLOCKABLE_IDS);
    }
}
