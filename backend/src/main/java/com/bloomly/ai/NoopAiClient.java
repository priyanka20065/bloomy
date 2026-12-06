package com.bloomly.ai;

import java.util.List;

import org.springframework.http.HttpStatus;

public class NoopAiClient implements AiClient {
    @Override public boolean enabled() { return false; }
    @Override public String provider() { return "none"; }
    @Override public FoodScanResult analyzeFood(byte[] image, String mime, String hint) {
        throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "ai_disabled", "AI food recognition is not set up yet");
    }
    @Override public String transcribe(byte[] audio, String mime, String language) {
        throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "ai_disabled", "Speech to text is not set up yet");
    }
    @Override public String chat(List<ChatTurn> history, String message, List<String> memories) {
        throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "ai_disabled", "The assistant is not set up yet");
    }
}
