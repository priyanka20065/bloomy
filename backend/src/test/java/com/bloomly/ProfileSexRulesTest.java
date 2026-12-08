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

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** profile.sex: optional, one of female, male, other, prefer_not; null clears it. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class ProfileSexRulesTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private String token() throws Exception {
        String email = "s" + UUID.randomUUID() + "@example.com";
        String res = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "T", "email", email, "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("token").asText();
    }

    private MvcResult send(String t, Map<String, Object> body) throws Exception {
        return mvc.perform(patch("/api/me/profile").header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andReturn();
    }

    private JsonNode profile(MvcResult r) throws Exception {
        return json.readTree(r.getResponse().getContentAsString()).get("profile");
    }

    @Test
    void acceptsEachValidValue() throws Exception {
        String t = token();
        for (String v : new String[]{"female", "male", "other", "prefer_not"}) {
            MvcResult r = send(t, Map.of("sex", v));
            assertEquals(200, r.getResponse().getStatus(), v);
            assertEquals(v, profile(r).get("sex").asText());
        }
    }

    @Test
    void rejectsInvalidValuesNamingSex() throws Exception {
        String t = token();
        for (Object v : new Object[]{"Male", "man", "", 1, true}) {
            MvcResult r = send(t, Map.of("sex", v));
            assertEquals(400, r.getResponse().getStatus(), String.valueOf(v));
            assertTrue(r.getResponse().getContentAsString().contains("sex"));
        }
    }

    @Test
    void nullClearsSex() throws Exception {
        String t = token();
        send(t, Map.of("sex", "male"));
        Map<String, Object> clear = new HashMap<>();
        clear.put("sex", null);
        MvcResult r = send(t, clear);
        assertEquals(200, r.getResponse().getStatus());
        assertTrue(profile(r).get("sex") == null || profile(r).get("sex").isNull());
    }

    @Test
    void profilesWithoutSexStillValidate() throws Exception {
        String t = token();
        MvcResult r = send(t, Map.of("age", 30, "cycleLength", 28));
        assertEquals(200, r.getResponse().getStatus());
        assertFalse(profile(r).has("sex"));
    }
}
