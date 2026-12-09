package com.bloomly.ai;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

import java.time.Duration;

/** Builds the AiClient from bloomly.ai.* only. The key is used for outbound headers and never exposed. */
@Configuration
public class AiConfig {
    @Bean
    ScanRateLimiter scanLimiter(@Value("${bloomly.ai.scans-per-hour:20}") int limit) {
        return new ScanRateLimiter(limit);
    }
    /** Separate bucket from food scans. */
    @Bean
    ScanRateLimiter transcribeLimiter(@Value("${bloomly.ai.transcribes-per-hour:30}") int limit) {
        return new ScanRateLimiter(limit);
    }
    /** Feedback messages: separate bucket, 10 per user per hour. */
    @Bean
    ScanRateLimiter feedbackLimiter(@Value("${bloomly.feedback.per-hour:10}") int limit) {
        return new ScanRateLimiter(limit);
    }
    /** Separate bucket from food scans and transcriptions. */
    @Bean
    ScanRateLimiter chatLimiter(@Value("${bloomly.ai.chats-per-hour:60}") int limit) {
        return new ScanRateLimiter(limit);
    }
    /** Partner messages: separate bucket, 120 per user per hour. */
    @Bean
    ScanRateLimiter partnerMessageLimiter(@Value("${bloomly.partner.messages-per-hour:120}") int limit) {
        return new ScanRateLimiter(limit);
    }
    @Bean
    AiClient aiClient(@Value("${bloomly.ai.provider:none}") String provider,
                      @Value("${bloomly.ai.api-key:}") String apiKey,
                      @Value("${bloomly.ai.model:}") String model,
                      @Value("${bloomly.ai.base-url:}") String baseUrl,
                      @Value("${bloomly.ai.transcribe-model:}") String transcribeModel,
                      @Value("${bloomly.ai.timeout-seconds:30}") int timeoutSeconds) {
        String p = provider == null ? "none" : provider.trim().toLowerCase();
        if (apiKey == null || apiKey.isBlank()) return new NoopAiClient();
        SimpleClientHttpRequestFactory f = new SimpleClientHttpRequestFactory();
        f.setConnectTimeout(Duration.ofSeconds(10));
        f.setReadTimeout(Duration.ofSeconds(timeoutSeconds));
        String m = model == null ? "" : model.trim();
        String base = baseUrl == null ? "" : baseUrl.trim();
        switch (p) {
            case "openai" -> {
                RestClient rc = RestClient.builder().requestFactory(f)
                        .baseUrl(base.isEmpty() ? OpenAiClient.DEFAULT_BASE : base)
                        .defaultHeader("Authorization", "Bearer " + apiKey.trim())
                        .defaultHeader("Content-Type", "application/json").build();
                return new OpenAiClient(rc, m.isEmpty() ? OpenAiClient.DEFAULT_MODEL : m, transcribeModel);
            }
            case "gemini" -> {
                SimpleClientHttpRequestFactory gf = new SimpleClientHttpRequestFactory();
                gf.setConnectTimeout(Duration.ofSeconds(5));
                gf.setReadTimeout(Duration.ofMillis(Math.min(timeoutSeconds * 1000L, GeminiClient.ATTEMPT_MS)));
                RestClient rc = RestClient.builder().requestFactory(gf)
                        .baseUrl(base.isEmpty() ? GeminiClient.DEFAULT_BASE : base)
                        .defaultHeader("x-goog-api-key", apiKey.trim())
                        .defaultHeader("Content-Type", "application/json").build();
                return new GeminiClient(rc, m);
            }
            default -> {
                return new NoopAiClient();
            }
        }
    }
}
