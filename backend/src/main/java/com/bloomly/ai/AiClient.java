package com.bloomly.ai;

import java.util.List;

/**
 * Provider-agnostic AI access. Keep implementations free of web concerns.
 */
public interface AiClient {
    boolean enabled();

    /** Name of the provider ("none", "openai", "gemini"). */
    String provider();

    /**
     * Estimate the foods in a photo.
     * @throws AiException with code ai_failed on provider, network or parse failure
     */
    FoodScanResult analyzeFood(byte[] image, String mime, String hint);
    /**
     * Speech to text. Returns the transcript trimmed and clamped to {@link Transcripts#MAX_CHARS}.
     * @param language optional language code such as "en"; may be null
     * @throws AiException with code ai_failed on provider, network or parse failure
     */
    String transcribe(byte[] audio, String mime, String language);

    /**
     * Supportive, non-clinical companion reply guided by {@link ChatPrompt#SYSTEM}.
     * Returns the reply trimmed and clamped with {@link ChatPrompt#clamp(String)}.
     * @param history prior turns, oldest first; already bounded by the caller
     * @param message the user's new message, already trimmed and size-checked by the caller
     * @param memories plain memory texts the user chose as context; may be empty
     * @throws AiException with code ai_failed on provider, network or parse failure
     */
    String chat(List<ChatTurn> history, String message, List<String> memories);

    /** One prior chat turn; role is "user" or "assistant". */
    record ChatTurn(String role, String text) {}
}
