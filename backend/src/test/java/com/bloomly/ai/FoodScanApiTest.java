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
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = "bloomly.ai.scans-per-hour=3")
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class FoodScanApiTest {
    static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0, 0, 0};

    /** Toggled per test; one shared bean keeps the Spring context cached. */
    static class FakeAi implements AiClient {
        volatile boolean on;
        volatile boolean fail;
        @Override public boolean enabled() { return on; }
        @Override public String provider() { return "fake"; }
        @Override public String transcribe(byte[] audio, String mime, String language) { return "unused"; }
        @Override public String chat(List<ChatTurn> history, String message, List<String> memories) { throw AiException.failed(); }
        @Override public FoodScanResult analyzeFood(byte[] image, String mime, String hint) {
            if (fail) throw AiException.failed();
            return new FoodScanResult("fake", List.of(new FoodScanResult.Item("Dal", "1 bowl", 150, 180, 9, 24, 5, 6, 0.8)), "hint=" + hint);
        }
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

    private MockMultipartHttpServletRequestBuilder scan(String token, MockMultipartFile f) {
        MockMultipartHttpServletRequestBuilder b = multipart("/api/ai/food-scan").file(f);
        return (MockMultipartHttpServletRequestBuilder) b.header("Authorization", "Bearer " + token);
    }

    private static MockMultipartFile png() { return new MockMultipartFile("image", "a.png", "image/png", PNG); }

    @Test
    void requiresAuth() throws Exception {
        mvc.perform(get("/api/ai/status")).andExpect(status().isUnauthorized());
        mvc.perform(multipart("/api/ai/food-scan").file(png())).andExpect(status().isUnauthorized());
    }

    @Test
    void disabledReturns503AndStatusFalse() throws Exception {
        ai.on = false;
        String t = token();
        mvc.perform(get("/api/ai/status").header("Authorization", "Bearer " + t))
                .andExpect(status().isOk()).andExpect(jsonPath("$.foodScan").value(false)).andExpect(jsonPath("$.chat").value(false));
        mvc.perform(scan(t, png())).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("ai_disabled"))
                .andExpect(jsonPath("$.error").value("AI food recognition is not set up yet"));
    }

    @Test
    void rejectsBadFiles() throws Exception {
        ai.on = true;
        String t = token();
        mvc.perform(scan(t, new MockMultipartFile("image", "a.txt", "text/plain", "hello world, not an image".getBytes())))
                .andExpect(status().isUnsupportedMediaType()).andExpect(jsonPath("$.code").value("unsupported_type"));
        mvc.perform(scan(t, new MockMultipartFile("image", "a.png", "image/png", "not really a png at all".getBytes())))
                .andExpect(status().isUnsupportedMediaType());
        mvc.perform(scan(t, new MockMultipartFile("image", "a.png", "image/png", new byte[0]))).andExpect(status().isBadRequest());
        byte[] big = new byte[6 * 1024 * 1024 + 1];
        System.arraycopy(PNG, 0, big, 0, PNG.length);
        mvc.perform(scan(t, new MockMultipartFile("image", "a.png", "image/png", big)))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.code").value("image_too_large"));
        mvc.perform(scan(t, png()).param("hint", "x".repeat(201))).andExpect(status().isBadRequest());
        mvc.perform(scan(t, png()).param("mealType", "brunch")).andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/ai/food-scan").header("Authorization", "Bearer " + t)).andExpect(status().isBadRequest());
    }

    @Test
    void happyPathThenProviderFailureThenRateLimit() throws Exception {
        ai.on = true;
        ai.fail = false;
        String t = token();
        JsonNode ok = json.readTree(mvc.perform(scan(t, png()).param("hint", " dal ").param("mealType", "lunch"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertTrue(ok.get("estimate").asBoolean());
        assertEquals("fake", ok.get("provider").asText());
        assertEquals("Dal", ok.get("items").get(0).get("name").asText());
        assertEquals("hint=dal", ok.get("notes").asText());
        ai.fail = true;
        mvc.perform(scan(t, png())).andExpect(status().isBadGateway()).andExpect(jsonPath("$.code").value("ai_failed"));
        ai.fail = false;
        mvc.perform(scan(t, png())).andExpect(status().isOk());
        mvc.perform(scan(t, png())).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("rate_limited"));
        // another user is unaffected
        mvc.perform(scan(token(), png())).andExpect(status().isOk());
        ai.on = false;
    }
}
