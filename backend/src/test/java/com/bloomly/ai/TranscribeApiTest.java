package com.bloomly.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = "bloomly.ai.transcribes-per-hour=2")
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class TranscribeApiTest {
    static final byte[] WEBM = {0x1A, 0x45, (byte) 0xDF, (byte) 0xA3, 1, 2, 3, 4};

    static class FakeAi implements AiClient {
        volatile boolean on;
        volatile boolean fail;
        volatile String lastLanguage;
        @Override public boolean enabled() { return on; }
        @Override public String provider() { return "fake"; }
        @Override public FoodScanResult analyzeFood(byte[] image, String mime, String hint) { throw AiException.failed(); }
        @Override public String transcribe(byte[] audio, String mime, String language) {
            if (fail) throw AiException.transcribeFailed();
            lastLanguage = language;
            return "hello " + mime;
        }
        @Override public String chat(java.util.List<ChatTurn> history, String message, java.util.List<String> memories) { throw AiException.failed(); }
    }

    @TestConfiguration
    static class Cfg {
        @Bean @Primary FakeAi fakeAi() { return new FakeAi(); }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired FakeAi ai;

    private String token() throws Exception {
        String r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "T", "email", "u" + UUID.randomUUID() + "@example.com", "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        return json.readTree(r).get("token").asText();
    }

    private ResultActions send(String token, byte[] bytes, String type, String language) throws Exception {
        var b = multipart("/api/ai/transcribe").file(new MockMultipartFile("audio", "a.webm", type, bytes));
        if (language != null) b.param("language", language);
        return mvc.perform(b.header("Authorization", "Bearer " + token));
    }

    @Test
    void transcribesAndReportsStatus() throws Exception {
        ai.on = true; ai.fail = false;
        String t = token();
        send(t, WEBM, "audio/webm;codecs=opus", "en-US").andExpect(status().isOk())
                .andExpect(jsonPath("$.text").value("hello audio/webm")).andExpect(jsonPath("$.provider").value("fake"));
        assertEquals("en-US", ai.lastLanguage);
        mvc.perform(get("/api/ai/status").header("Authorization", "Bearer " + t)).andExpect(jsonPath("$.transcribe").value(true))
                .andExpect(jsonPath("$.foodScan").value(true)).andExpect(jsonPath("$.chat").value(true));
    }

    @Test
    void disabledGives503() throws Exception {
        ai.on = false;
        String t = token();
        send(t, WEBM, "audio/webm", null).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("ai_disabled"));
        mvc.perform(get("/api/ai/status").header("Authorization", "Bearer " + t)).andExpect(jsonPath("$.transcribe").value(false));
    }

    @Test
    void providerFailureGives502WithoutDetails() throws Exception {
        ai.on = true; ai.fail = true;
        try {
            send(token(), WEBM, "audio/webm", null).andExpect(status().isBadGateway()).andExpect(jsonPath("$.code").value("ai_failed"));
        } finally { ai.fail = false; }
    }

    @Test
    void badInput() throws Exception {
        ai.on = true; ai.fail = false;
        String t = token();
        send(t, WEBM, "image/png", null).andExpect(status().isUnsupportedMediaType());
        send(t, WEBM, "audio/ogg", null).andExpect(status().isUnsupportedMediaType());
        send(t, new byte[0], "audio/webm", null).andExpect(status().isBadRequest());
        send(t, WEBM, "audio/webm", "not a lang!").andExpect(status().isBadRequest());
        byte[] big = new byte[10 * 1024 * 1024 + 1];
        System.arraycopy(WEBM, 0, big, 0, 4);
        send(t, big, "audio/webm", null).andExpect(status().isPayloadTooLarge());
        mvc.perform(post("/api/ai/transcribe")).andExpect(status().isUnauthorized());
    }

    @Test
    void rateLimitedPerUser() throws Exception {
        ai.on = true; ai.fail = false;
        String a = token(), b = token();
        send(a, WEBM, "audio/webm", null).andExpect(status().isOk());
        send(a, WEBM, "audio/webm", null).andExpect(status().isOk());
        send(a, WEBM, "audio/webm", null).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("rate_limited"));
        send(b, WEBM, "audio/webm", null).andExpect(status().isOk());
    }

    @Test
    void parsesOpenAiAndGeminiResponses() throws Exception {
        JsonNode openai = json.readTree("{\"text\":\"  hi there \"}");
        assertEquals("hi there", Transcripts.clean(OpenAiClient.extractTranscript(openai)));
        JsonNode gemini = json.readTree("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\" good morning\\n\"}]}}]}");
        assertEquals("good morning", Transcripts.clean(GeminiClient.extractText(gemini)));
        assertNull(GeminiClient.extractText(json.readTree("{\"candidates\":[]}")));
        assertNull(OpenAiClient.extractTranscript(json.readTree("{}")));
        AiException e = assertThrows(AiException.class, () -> Transcripts.clean(null));
        assertEquals("ai_failed", e.code());
        assertEquals(Transcripts.MAX_CHARS, Transcripts.clean("x".repeat(30000)).length());
    }

    @Test
    void noopClientIsDisabled() {
        AiException e = assertThrows(AiException.class, () -> new NoopAiClient().transcribe(WEBM, "audio/webm", null));
        assertEquals("ai_disabled", e.code());
    }
}
