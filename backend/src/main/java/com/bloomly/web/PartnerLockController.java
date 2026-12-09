package com.bloomly.web;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * The Partner password endpoints. They need the normal session token only; every other
 * {@code /api/partner} endpoint also needs the {@code X-Partner-Unlock} token (see {@link PartnerLockInterceptor}).
 */
@RestController
@RequestMapping(PartnerLockController.BASE)
public class PartnerLockController {
    public static final String BASE = "/api/partner/lock";

    public record PasswordRequest(Object password) {}
    public record ChangeRequest(Object current, Object next) {}
    public record ResetRequest(Object accountPassword, Object next) {}

    private final PartnerLockService lock;

    public PartnerLockController(PartnerLockService lock) {
        this.lock = lock;
    }

    @GetMapping
    public Map<String, Object> state(Authentication auth) {
        return Map.of("hasPassword", lock.hasPassword(MeController.uid(auth)));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> set(Authentication auth, @RequestBody PasswordRequest req) {
        return view(lock.set(MeController.uid(auth), req.password()));
    }

    @PostMapping("/unlock")
    public Map<String, Object> unlock(Authentication auth, @RequestBody PasswordRequest req) {
        return view(lock.unlock(MeController.uid(auth), req.password()));
    }

    @PostMapping("/change")
    public Map<String, Object> change(Authentication auth, @RequestHeader(value = PartnerLockService.HEADER, required = false) String token,
                                      @RequestBody ChangeRequest req) {
        UUID me = MeController.uid(auth);
        return view(lock.change(me, token, req.current(), req.next()));
    }

    @PostMapping("/reset")
    public Map<String, Object> reset(Authentication auth, @RequestBody ResetRequest req) {
        return view(lock.reset(MeController.uid(auth), req.accountPassword(), req.next()));
    }

    @PostMapping("/lock")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void lockNow(Authentication auth) {
        lock.lockNow(MeController.uid(auth));
    }

    private static Map<String, Object> view(PartnerLockService.Unlocked u) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("token", u.token());
        v.put("expiresAt", u.expiresAt());
        return v;
    }
}
