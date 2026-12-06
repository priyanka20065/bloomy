package com.bloomly.ai;

import com.bloomly.files.FileTypes;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/ai")
public class AiController {
    static final long MAX_IMAGE_BYTES = 6L * 1024 * 1024;
    static final int MAX_HINT = 200;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png", "image/webp");
    private static final Set<String> MEAL_TYPES = Set.of("breakfast", "lunch", "dinner", "snack");

    static final int MAX_CHAT_MESSAGE = 4000;
    static final int MAX_CHAT_HISTORY = 10;
    static final int MAX_CHAT_MEMORIES = 20;
    static final int MAX_CHAT_MEMORY = 1000;
    private static final Set<String> CHAT_ROLES = Set.of("user", "assistant");

    private final AiClient ai;
    private final ScanRateLimiter limiter;
    private final ScanRateLimiter transcribeLimiter;
    private final ScanRateLimiter chatLimiter;

    public AiController(AiClient ai, @Qualifier("scanLimiter") ScanRateLimiter limiter,
                        @Qualifier("transcribeLimiter") ScanRateLimiter transcribeLimiter,
                        @Qualifier("chatLimiter") ScanRateLimiter chatLimiter) {
        this.ai = ai;
        this.limiter = limiter;
        this.transcribeLimiter = transcribeLimiter;
        this.chatLimiter = chatLimiter;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        return Map.of("foodScan", ai.enabled(), "transcribe", ai.enabled(), "chat", ai.enabled());
    }

    /**
     * Chat request body. Fields are bound loosely so a wrong type yields a 400 naming the field
     * instead of a generic malformed-body error.
     */
    public record ChatRequest(Object message, Object history, Object memories) {}

    /** One supportive reply. Message, history and memory text are never stored or logged here. */
    @PostMapping("/chat")
    public Map<String, Object> chat(Authentication auth, @RequestBody ChatRequest req) {
        String message = chatMessage(req.message());
        List<AiClient.ChatTurn> history = chatHistory(req.history());
        List<String> memories = chatMemories(req.memories());
        if (!ai.enabled()) throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "ai_disabled", "The assistant is not set up yet");
        if (!chatLimiter.tryAcquire((UUID) auth.getPrincipal()))
            throw bad(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "You have reached the hourly limit for chat messages. Please try again later.");
        String reply = ai.chat(history, message, memories);
        return Map.of("reply", reply, "provider", ai.provider());
    }

    private static String chatMessage(Object value) {
        if (!(value instanceof String s) || s.trim().isEmpty() || s.trim().length() > MAX_CHAT_MESSAGE)
            throw bad(HttpStatus.BAD_REQUEST, "invalid_message", "message must be 1 to " + MAX_CHAT_MESSAGE + " characters");
        return s.trim();
    }

    private static List<AiClient.ChatTurn> chatHistory(Object value) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> list))
            throw bad(HttpStatus.BAD_REQUEST, "invalid_history", "history must be a list of turns");
        if (list.size() > MAX_CHAT_HISTORY)
            throw bad(HttpStatus.BAD_REQUEST, "invalid_history", "history must have at most " + MAX_CHAT_HISTORY + " turns");
        List<AiClient.ChatTurn> turns = new ArrayList<>(list.size());
        for (int i = 0; i < list.size(); i++) {
            String at = "history[" + i + "]";
            if (!(list.get(i) instanceof Map<?, ?> turn))
                throw bad(HttpStatus.BAD_REQUEST, "invalid_history", at + " must be an object with role and text");
            if (!(turn.get("role") instanceof String role) || !CHAT_ROLES.contains(role))
                throw bad(HttpStatus.BAD_REQUEST, "invalid_history", at + ".role must be user or assistant");
            if (!(turn.get("text") instanceof String text) || text.trim().length() > MAX_CHAT_MESSAGE)
                throw bad(HttpStatus.BAD_REQUEST, "invalid_history", at + ".text must be text of at most " + MAX_CHAT_MESSAGE + " characters");
            turns.add(new AiClient.ChatTurn(role, text.trim()));
        }
        return turns;
    }

    private static List<String> chatMemories(Object value) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> list))
            throw bad(HttpStatus.BAD_REQUEST, "invalid_memories", "memories must be a list of text");
        if (list.size() > MAX_CHAT_MEMORIES)
            throw bad(HttpStatus.BAD_REQUEST, "invalid_memories", "memories must have at most " + MAX_CHAT_MEMORIES + " items");
        List<String> out = new ArrayList<>(list.size());
        for (int i = 0; i < list.size(); i++) {
            if (!(list.get(i) instanceof String text) || text.trim().length() > MAX_CHAT_MEMORY)
                throw bad(HttpStatus.BAD_REQUEST, "invalid_memories", "memories[" + i + "] must be text of at most " + MAX_CHAT_MEMORY + " characters");
            out.add(text.trim());
        }
        return out;
    }

    /** The image is analysed in memory and never stored. */
    @PostMapping(value = "/food-scan", consumes = "multipart/form-data")
    public Map<String, Object> foodScan(Authentication auth,
                                        @RequestParam("image") MultipartFile image,
                                        @RequestParam(value = "hint", required = false) String hint,
                                        @RequestParam(value = "mealType", required = false) String mealType) throws IOException {
        if (image.isEmpty()) throw bad(HttpStatus.BAD_REQUEST, "invalid_image", "Please choose a photo");
        if (image.getSize() > MAX_IMAGE_BYTES) throw bad(HttpStatus.PAYLOAD_TOO_LARGE, "image_too_large", "That photo is too large (max 6 MB)");
        String mime = image.getContentType() == null ? "" : image.getContentType().toLowerCase();
        if (!TYPES.contains(mime)) throw bad(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_type", "Please use a JPEG, PNG or WebP photo");
        if (hint != null && hint.length() > MAX_HINT) throw bad(HttpStatus.BAD_REQUEST, "invalid_hint", "The description is too long (max " + MAX_HINT + " characters)");
        if (mealType != null && !mealType.isBlank() && !MEAL_TYPES.contains(mealType)) throw bad(HttpStatus.BAD_REQUEST, "invalid_meal_type", "Unknown meal type");
        byte[] bytes = image.getBytes();
        if (!matchesMagic(bytes, mime)) throw bad(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_type", "That file is not a valid JPEG, PNG or WebP photo");
        if (!ai.enabled()) throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "ai_disabled", "AI food recognition is not set up yet");
        if (!limiter.tryAcquire((UUID) auth.getPrincipal()))
            throw bad(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "You have reached the hourly limit for photo scans. Please try again later.");
        FoodScanResult r = ai.analyzeFood(bytes, mime, hint == null ? null : hint.trim());
        return Map.of("provider", r.provider(), "items", r.items(), "notes", r.notes() == null ? "" : r.notes(), "estimate", true);
    }

    /** Audio is transcribed in memory and never stored. */
    @PostMapping(value = "/transcribe", consumes = "multipart/form-data")
    public Map<String, Object> transcribe(Authentication auth,
                                          @RequestParam("audio") MultipartFile audio,
                                          @RequestParam(value = "language", required = false) String language) throws IOException {
        if (audio.isEmpty()) throw bad(HttpStatus.BAD_REQUEST, "invalid_audio", "Please send a recording");
        if (audio.getSize() > FileTypes.MAX_BYTES) throw bad(HttpStatus.PAYLOAD_TOO_LARGE, "too_large", "That recording is too large (max 10 MB)");
        String mime = FileTypes.normalize(audio.getContentType());
        if (!FileTypes.allowed("voice", mime)) throw bad(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_type", "Please use a webm, ogg, mp4, mp3, wav or aac recording");
        if (language != null && !language.isBlank() && (language.length() > 20 || !language.matches("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$")))
            throw bad(HttpStatus.BAD_REQUEST, "invalid_language", "language must be a language code such as en or en-US");
        byte[] bytes = audio.getBytes();
        if (!FileTypes.matchesMagic(bytes, mime)) throw bad(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_type", "That file is not a valid recording");
        if (!ai.enabled()) throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "ai_disabled", "Speech to text is not set up yet");
        if (!transcribeLimiter.tryAcquire((UUID) auth.getPrincipal()))
            throw bad(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "You have reached the hourly limit for transcriptions. Please try again later.");
        String text = ai.transcribe(bytes, mime, language == null || language.isBlank() ? null : language.trim());
        return Map.of("text", text, "provider", ai.provider());
    }
    private static AiException bad(HttpStatus s, String code, String msg) {
        return new AiException(s, code, msg);
    }

    static boolean matchesMagic(byte[] b, String mime) {
        if (b.length < 12) return false;
        return switch (mime) {
            case "image/jpeg" -> (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8;
            case "image/png" -> (b[0] & 0xFF) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G';
            case "image/webp" -> b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F' && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P';
            default -> false;
        };
    }
}
