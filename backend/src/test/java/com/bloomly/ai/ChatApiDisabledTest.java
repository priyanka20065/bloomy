package com.bloomly.ai;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/**
 * POST /api/ai/chat with the default NoopAiClient (no fake bean). A key is configured but the
 * provider is "none", so AiConfig still builds the Noop client; the key must never be returned.
 */
@SpringBootTest(properties = {"bloomly.ai.provider=none", "bloomly.ai.api-key=" + ChatApiDisabledTest.KEY})
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class ChatApiDisabledTest {
    static final String KEY = "sk-chat-disabled-SENTINEL-KEY-41be02";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AiClient ai;

    private String token() throws Exception {
        String r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "T", "email", "d" + UUID.randomUUID() + "@example.com", "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        return json.readTree(r).get("token").asText();
    }

    private MvcResult chat(String token, String body) throws Exception {
        MvcResult r = mvc.perform(post("/api/ai/chat").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
        assertFalse(r.getResponse().getContentAsString().contains(KEY));
        return r;
    }

    @Test
    void defaultNoopClientGives503AiDisabled() throws Exception {
        assertInstanceOf(NoopAiClient.class, ai);
        String t = token();
        MvcResult r = chat(t, "{\"message\":\"hello\",\"history\":[{\"role\":\"user\",\"text\":\"hi\"}],\"memories\":[\"tea\"]}");
        assertEquals(503, r.getResponse().getStatus());
        assertEquals("ai_disabled", json.readTree(r.getResponse().getContentAsString()).get("code").asText());

        // validation still runs first and names the field
        MvcResult bad = chat(t, "{\"message\":\"" + "z".repeat(4001) + "\"}");
        assertEquals(400, bad.getResponse().getStatus());
        assertEquals("invalid_message", json.readTree(bad.getResponse().getContentAsString()).get("code").asText());

        MvcResult status = mvc.perform(get("/api/ai/status").header("Authorization", "Bearer " + t)).andReturn();
        String s = status.getResponse().getContentAsString();
        assertFalse(s.contains(KEY));
        assertFalse(json.readTree(s).get("chat").asBoolean());
    }
}
