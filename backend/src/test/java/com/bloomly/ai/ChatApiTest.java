package com.bloomly.ai;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * POST /api/ai/chat with a fake enabled AiClient. A sentinel provider key is configured so every
 * response can be checked for key leakage; the low chat limit exercises the 429 path.
 */
@SpringBootTest(properties = {"bloomly.ai.chats-per-hour=2", "bloomly.ai.api-key=" + ChatApiTest.KEY})
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class ChatApiTest {
    static final String KEY = "sk-chat-test-SENTINEL-KEY-7f3a9c";

    static class FakeAi implements AiClient {
        volatile boolean on = true;
        volatile boolean fail;
        volatile String lastMessage;
        volatile List<ChatTurn> lastHistory;
        volatile List<String> lastMemories;
        @Override public boolean enabled() { return on; }
        @Override public String provider() { return "fake"; }
        @Override public FoodScanResult analyzeFood(byte[] image, String mime, String hint) { throw AiException.failed(); }
        @Override public String transcribe(byte[] audio, String mime, String language) { throw AiException.transcribeFailed(); }
        @Override public String chat(List<ChatTurn> history, String message, List<String> memories) {
            lastMessage = message;
            lastHistory = history;
            lastMemories = memories;
            if (fail) throw AiException.failed();
            return "Bunny says: " + message;
        }
    }

    @TestConfiguration
    static class Cfg {
        @Bean @Primary FakeAi fakeAi() { return new FakeAi(); }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired FakeAi ai;

    @BeforeEach
    void reset() {
        ai.on = true; ai.fail = false;
        ai.lastMessage = null; ai.lastHistory = null; ai.lastMemories = null;
    }

    private String token() throws Exception {
        String r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "T", "email", "c" + UUID.randomUUID() + "@example.com", "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        return json.readTree(r).get("token").asText();
    }

    /** Performs the request and asserts the response body never contains the configured key. */
    private MvcResult call(MockHttpServletRequestBuilder b) throws Exception {
        MvcResult r = mvc.perform(b).andReturn();
        assertFalse(r.getResponse().getContentAsString().contains(KEY), "response must not contain the provider key");
        r.getResponse().getHeaderNames().forEach(h -> assertFalse(String.valueOf(r.getResponse().getHeader(h)).contains(KEY)));
        return r;
    }

    private MvcResult chat(String token, Object body) throws Exception {
        return call(post("/api/ai/chat").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    private static Map<String, Object> body(Object message, Object history, Object memories) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("message", message);
        if (history != null) m.put("history", history);
        if (memories != null) m.put("memories", memories);
        return m;
    }

    private void expectError(MvcResult r, int status, String code, String messagePart) throws Exception {
        assertEquals(status, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        var node = json.readTree(r.getResponse().getContentAsString());
        assertEquals(code, node.get("code").asText());
        if (messagePart != null) assertTrue(node.get("error").asText().contains(messagePart), node.get("error").asText());
    }

    @Test
    void enabledFakeReturnsReplyAndProviderWithTrimmedInputs() throws Exception {
        String t = token();
        List<Map<String, String>> history = List.of(
                Map.of("role", "user", "text", "  I feel tired  "),
                Map.of("role", "assistant", "text", "That sounds hard."));
        MvcResult r = chat(t, body("  hi bunny  ", history, List.of("  likes tea ", "walks at noon")));
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        var node = json.readTree(r.getResponse().getContentAsString());
        assertEquals("Bunny says: hi bunny", node.get("reply").asText());
        assertEquals("fake", node.get("provider").asText());
        assertEquals(2, node.size(), "only reply and provider are returned");

        assertEquals("hi bunny", ai.lastMessage);
        assertEquals(List.of(new AiClient.ChatTurn("user", "I feel tired"), new AiClient.ChatTurn("assistant", "That sounds hard.")), ai.lastHistory);
        assertEquals(List.of("likes tea", "walks at noon"), ai.lastMemories);

        // history and memories are optional
        MvcResult bare = chat(t, Map.of("message", "hello"));
        assertEquals(200, bare.getResponse().getStatus());
        assertEquals(List.of(), ai.lastHistory);
        assertEquals(List.of(), ai.lastMemories);
    }

    @Test
    void acceptsInputsAtEveryLimit() throws Exception {
        List<Map<String, String>> history = new ArrayList<>();
        for (int i = 0; i < AiController.MAX_CHAT_HISTORY; i++)
            history.add(Map.of("role", i % 2 == 0 ? "user" : "assistant", "text", "x".repeat(4000)));
        List<String> memories = Collections.nCopies(AiController.MAX_CHAT_MEMORIES, "m".repeat(1000));
        MvcResult r = chat(token(), body("y".repeat(4000), history, memories));
        assertEquals(200, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        assertEquals(4000, ai.lastMessage.length());
        assertEquals(10, ai.lastHistory.size());
        assertEquals(20, ai.lastMemories.size());
    }

    @Test
    void oversizeOrInvalidFieldsGive400NamingTheField() throws Exception {
        String t = token();
        expectError(chat(t, body("z".repeat(4001), null, null)), 400, "invalid_message", "message");
        expectError(chat(t, body("   ", null, null)), 400, "invalid_message", "message must be 1 to 4000 characters");
        expectError(chat(t, Map.of()), 400, "invalid_message", "message");
        expectError(chat(t, body(42, null, null)), 400, "invalid_message", "message");

        List<Map<String, String>> eleven = Collections.nCopies(11, Map.of("role", "user", "text", "hi"));
        expectError(chat(t, body("hi", eleven, null)), 400, "invalid_history", "history must have at most 10 turns");
        expectError(chat(t, body("hi", List.of(Map.of("role", "user", "text", "x".repeat(4001))), null)),
                400, "invalid_history", "history[0].text");
        expectError(chat(t, body("hi", List.of(Map.of("role", "user", "text", "ok"), Map.of("role", "system", "text", "x")), null)),
                400, "invalid_history", "history[1].role must be user or assistant");
        expectError(chat(t, body("hi", "not a list", null)), 400, "invalid_history", "history");

        expectError(chat(t, body("hi", null, Collections.nCopies(21, "m"))), 400, "invalid_memories", "memories must have at most 20 items");
        expectError(chat(t, body("hi", null, List.of("ok", "m".repeat(1001)))), 400, "invalid_memories", "memories[1]");
        expectError(chat(t, body("hi", null, List.of(5))), 400, "invalid_memories", "memories[0]");

        assertNull(ai.lastMessage, "invalid requests never reach the AI client");
    }

    @Test
    void lowChatLimitGives429PerUser() throws Exception {
        String a = token(), b = token();
        assertEquals(200, chat(a, Map.of("message", "one")).getResponse().getStatus());
        assertEquals(200, chat(a, Map.of("message", "two")).getResponse().getStatus());
        ai.lastMessage = null;
        expectError(chat(a, Map.of("message", "three")), 429, "rate_limited", null);
        assertNull(ai.lastMessage, "a limited request never reaches the AI client");
        assertEquals(200, chat(b, Map.of("message", "other user")).getResponse().getStatus());
    }

    @Test
    void providerFailureGives502WithoutDetails() throws Exception {
        ai.fail = true;
        MvcResult r = chat(token(), Map.of("message", "hello"));
        expectError(r, 502, "ai_failed", null);
        assertFalse(r.getResponse().getContentAsString().contains("hello"));
    }

    @Test
    void disabledFakeGives503() throws Exception {
        ai.on = false;
        expectError(chat(token(), Map.of("message", "hello")), 503, "ai_disabled", null);
        assertNull(ai.lastMessage);
    }

    @Test
    void statusReportsChatEnabledWithoutKey() throws Exception {
        String t = token();
        MvcResult r = call(get("/api/ai/status").header("Authorization", "Bearer " + t));
        assertEquals(200, r.getResponse().getStatus());
        assertTrue(json.readTree(r.getResponse().getContentAsString()).get("chat").asBoolean());
        ai.on = false;
        MvcResult off = call(get("/api/ai/status").header("Authorization", "Bearer " + t));
        assertFalse(json.readTree(off.getResponse().getContentAsString()).get("chat").asBoolean());
    }

    @Test
    void requiresJwt() throws Exception {
        mvc.perform(post("/api/ai/chat").contentType(MediaType.APPLICATION_JSON).content("{\"message\":\"hi\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/ai/chat").header("Authorization", "Bearer not-a-token")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"message\":\"hi\"}"))
                .andExpect(status().isUnauthorized());
        assertNull(ai.lastMessage);
    }
}
