package com.bloomly.ai;

import org.springframework.http.HttpStatus;

/** Error with a stable machine code; the message is safe to show to the user (no keys, no stack). */
public class AiException extends RuntimeException {
    private final HttpStatus status;
    private final String code;

    public AiException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public static AiException failed() {
        return new AiException(HttpStatus.BAD_GATEWAY, "ai_failed", "The AI service could not analyse this photo. Please try again.");
    }

    public static AiException transcribeFailed() {
        return new AiException(HttpStatus.BAD_GATEWAY, "ai_failed", "The AI service could not transcribe this recording. Please try again.");
    }
    public HttpStatus status() { return status; }
    public String code() { return code; }
}
