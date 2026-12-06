package com.bloomly.web;

import com.bloomly.domain.FeedbackRepository;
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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class FeedbackTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired FeedbackRepository repo;

    private String[] register() throws Exception {
        String email = "fb" + UUID.randomUUID() + "@example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "Fb", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new String[]{n.get("token").asText(), email};
    }

    private MvcResult send(String token, Map<String, Object> body) throws Exception {
        return mvc.perform(post("/api/feedback").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andReturn();
    }

    private static Map<String, Object> body(Object rating, Object message) {
        Map<String, Object> m = new HashMap<>();
        if (rating != null) m.put("rating", rating);
        if (message != null) m.put("message", message);
        return m;
    }

    @Test
    void createReturns201WithIdAndStoresTrimmedMessage() throws Exception {
        String token = register()[0];
        MvcResult r = send(token, body(4, "  Lovely app  "));
        assertEquals(201, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        UUID id = UUID.fromString(json.readTree(r.getResponse().getContentAsString()).get("id").asText());
        var f = repo.findById(id).orElseThrow();
        assertEquals("Lovely app", f.getMessage());
        assertEquals(4, f.getRating());
        assertNotNull(f.getCreatedAt());
        // rating is optional
        assertEquals(201, send(token, body(null, "No rating")).getResponse().getStatus());
    }

    @Test
    void invalidBodiesGet400NamingTheField() throws Exception {
        String token = register()[0];
        Map<String, Map<String, Object>> cases = Map.of(
                "message", body(3, null),
                "message ", body(3, "   "),
                "message  ", body(3, "x".repeat(2001)),
                "rating", body(0, "hi"),
                "rating ", body(6, "hi"),
                "rating  ", body("5", "hi"),
                "appVersion", Map.of("message", "hi", "appVersion", "v".repeat(41)));
        for (var e : cases.entrySet()) {
            MvcResult r = send(token, e.getValue());
            assertEquals(400, r.getResponse().getStatus(), e.getKey());
            assertTrue(r.getResponse().getContentAsString().contains(e.getKey().trim()), r.getResponse().getContentAsString());
        }
        assertEquals(201, send(token, body(5, "x".repeat(2000))).getResponse().getStatus());
    }

    @Test
    void unauthenticatedGets401() throws Exception {
        mvc.perform(post("/api/feedback").contentType(MediaType.APPLICATION_JSON)
                .content("{\"message\":\"hi\"}")).andExpect(status().isUnauthorized());
    }

    @Test
    void eleventhMessageInAnHourGets429() throws Exception {
        String token = register()[0];
        for (int i = 0; i < 10; i++)
            assertEquals(201, send(token, body(null, "msg " + i)).getResponse().getStatus());
        assertEquals(429, send(token, body(null, "one too many")).getResponse().getStatus());
        // another user is unaffected
        assertEquals(201, send(register()[0], body(null, "fine")).getResponse().getStatus());
    }

    @Test
    void deletingTheAccountRemovesFeedbackRows() throws Exception {
        String[] s = register();
        MvcResult other = send(register()[0], body(null, "keep me"));
        UUID keepId = UUID.fromString(json.readTree(other.getResponse().getContentAsString()).get("id").asText());
        MvcResult mine = send(s[0], body(2, "delete me"));
        UUID mineId = UUID.fromString(json.readTree(mine.getResponse().getContentAsString()).get("id").asText());
        assertTrue(repo.existsById(mineId));

        mvc.perform(delete("/api/me").header("Authorization", "Bearer " + s[0])).andExpect(status().isNoContent());

        assertFalse(repo.existsById(mineId));
        assertTrue(repo.existsById(keepId));
    }
}
