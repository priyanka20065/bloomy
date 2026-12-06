package com.bloomly.web;

import com.bloomly.ai.ScanRateLimiter;
import com.bloomly.domain.Feedback;
import com.bloomly.domain.FeedbackRepository;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;

/** Send-feedback endpoint. The message text is stored only in the database and is never logged. */
@RestController
@RequestMapping("/api/feedback")
public class FeedbackController {

    /** Fields are bound loosely so a wrong type yields a 400 naming the field. */
    public record FeedbackRequest(Object rating, Object message, Object appVersion) {}

    private final FeedbackRepository repo;
    private final ScanRateLimiter limiter;

    public FeedbackController(FeedbackRepository repo, @Qualifier("feedbackLimiter") ScanRateLimiter limiter) {
        this.repo = repo;
        this.limiter = limiter;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> create(Authentication auth, @RequestBody FeedbackRequest req) {
        UUID user = (UUID) auth.getPrincipal();
        Integer rating = rating(req.rating());
        String message = message(req.message());
        String appVersion = appVersion(req.appVersion());
        if (!limiter.tryAcquire(user))
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "You have sent a lot of feedback recently. Please try again later.");
        Feedback f = new Feedback();
        f.setUserId(user);
        f.setRating(rating);
        f.setMessage(message);
        f.setAppVersion(appVersion);
        repo.save(f);
        return Map.of("id", f.getId());
    }

    private static Integer rating(Object v) {
        if (v == null) return null;
        if (v instanceof Integer i && i >= 1 && i <= 5) return i;
        throw bad("rating must be a whole number from 1 to 5");
    }

    private static String message(Object v) {
        if (!(v instanceof String s) || s.trim().isEmpty() || s.trim().length() > Feedback.MAX_MESSAGE)
            throw bad("message must be 1 to " + Feedback.MAX_MESSAGE + " characters");
        return s.trim();
    }

    private static String appVersion(Object v) {
        if (v == null) return null;
        if (!(v instanceof String s) || s.trim().length() > Feedback.MAX_APP_VERSION)
            throw bad("appVersion must be text of at most " + Feedback.MAX_APP_VERSION + " characters");
        return s.trim().isEmpty() ? null : s.trim();
    }

    private static ResponseStatusException bad(String msg) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
