package com.bloomly.web;

import com.bloomly.domain.PushOccurrence;
import com.bloomly.domain.PushOccurrenceRepository;
import com.bloomly.domain.PushSubscription;
import com.bloomly.domain.PushSubscriptionRepository;
import com.bloomly.push.Base64Url;
import com.bloomly.push.VapidKeys;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Web Push subscriptions and the reminder schedule. The schedule holds only type, route and tag, never user text. */
@RestController
@RequestMapping("/api/push")
public class PushController {
    /** Mirrors ReminderType in frontend src/lib/reminders/copy.ts. */
    static final Set<String> TYPES = Set.of("appointments", "medicines", "planner", "water", "bedtime", "habits", "partner");
    /** Mirrors TARGET_ROUTE values in frontend src/lib/reminders/copy.ts. */
    static final Set<String> ROUTES = Set.of("/life/appointments", "/health/medicines", "/life/weekly-planner",
            "/nutrition/hydration", "/health/sleep", "/life/habit-garden", "/life/partner");
    static final int MAX_ITEMS = 500;
    static final Duration PAST_SLACK = Duration.ofMinutes(5);
    static final Duration FUTURE_LIMIT = Duration.ofDays(8);

    public record Keys(Object p256dh, Object auth) {}
    /** Accepts the browser's PushSubscription.toJSON() shape ({endpoint, keys:{p256dh,auth}}) or flat p256dh/auth. */
    public record SubscriptionRequest(Object endpoint, Keys keys, Object p256dh, Object auth) {}
    public record EndpointRequest(Object endpoint) {}
    public record ScheduleItem(Object fireAt, Object type, Object route, Object tag) {}
    public record ScheduleRequest(List<ScheduleItem> items) {}

    private final VapidKeys vapid;
    private final PushSubscriptionRepository subs;
    private final PushOccurrenceRepository occurrences;

    public PushController(VapidKeys vapid, PushSubscriptionRepository subs, PushOccurrenceRepository occurrences) {
        this.vapid = vapid;
        this.subs = subs;
        this.occurrences = occurrences;
    }

    @GetMapping("/key")
    public Map<String, String> key() {
        return Map.of("publicKey", vapid.publicKey());
    }

    @PostMapping("/subscription")
    @Transactional
    public Map<String, Object> upsert(Authentication auth, @RequestBody SubscriptionRequest req) {
        UUID user = MeController.uid(auth);
        String endpoint = endpoint(req.endpoint());
        Object p = req.keys() != null && req.keys().p256dh() != null ? req.keys().p256dh() : req.p256dh();
        Object a = req.keys() != null && req.keys().auth() != null ? req.keys().auth() : req.auth();
        String p256dh = key(p, "p256dh", 65);
        String authSecret = key(a, "auth", 16);
        if (p256dh.charAt(0) == 0) throw bad("p256dh must be a P-256 public key");
        PushSubscription s = subs.findFirstByEndpoint(endpoint).orElseGet(PushSubscription::new);
        // A device that signs in as someone else takes over its own endpoint: drop the old owner's schedule for it.
        if (s.getUserId() != null && !s.getUserId().equals(user)) occurrences.deleteAllBySubscription(s.getId());
        s.setUserId(user);
        s.setEndpoint(endpoint);
        s.setP256dh(p256dh);
        s.setAuth(authSecret);
        subs.save(s);
        return Map.of("id", s.getId());
    }

    @DeleteMapping("/subscription")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void remove(Authentication auth, @RequestBody EndpointRequest req) {
        UUID user = MeController.uid(auth);
        String endpoint = endpoint(req.endpoint());
        subs.findFirstByEndpoint(endpoint).filter(s -> s.getUserId().equals(user)).ifPresent(s -> {
            occurrences.deleteAllBySubscription(s.getId());
            subs.deleteById(s.getId());
        });
    }

    @PutMapping("/schedule")
    @Transactional
    public Map<String, Object> schedule(Authentication auth, @RequestBody ScheduleRequest req) {
        UUID user = MeController.uid(auth);
        if (req.items() == null) throw bad("items must be a list");
        if (req.items().size() > MAX_ITEMS) throw bad("items must have at most " + MAX_ITEMS + " entries");
        Instant now = Instant.now();
        Instant min = now.minus(PAST_SLACK);
        Instant max = now.plus(FUTURE_LIMIT);
        List<PushOccurrence> rows = new ArrayList<>();
        for (ScheduleItem it : req.items()) {
            if (it == null) throw bad("items must not contain null");
            Instant at = fireAt(it.fireAt());
            if (at.isBefore(min) || at.isAfter(max)) throw bad("fireAt must be within the next 8 days");
            if (!(it.type() instanceof String type) || !TYPES.contains(type)) throw bad("type is not an allowed reminder type");
            if (!(it.route() instanceof String route) || !ROUTES.contains(route)) throw bad("route is not an allowed route");
            if (!(it.tag() instanceof String tag) || tag.isBlank() || tag.length() > PushOccurrence.MAX_TAG)
                throw bad("tag must be 1 to " + PushOccurrence.MAX_TAG + " characters");
            PushOccurrence o = new PushOccurrence();
            o.setUserId(user);
            o.setFireAt(at);
            o.setType(type);
            o.setRoute(route);
            o.setTag(tag);
            rows.add(o);
        }
        occurrences.deleteAllByUser(user);
        occurrences.saveAll(rows);
        return Map.of("count", rows.size());
    }

    private static Instant fireAt(Object v) {
        if (!(v instanceof String s)) throw bad("fireAt must be an ISO-8601 UTC instant");
        try {
            return Instant.parse(s);
        } catch (DateTimeParseException e) {
            throw bad("fireAt must be an ISO-8601 UTC instant");
        }
    }

    private static String endpoint(Object v) {
        if (!(v instanceof String s) || s.isBlank() || s.length() > PushSubscription.MAX_ENDPOINT)
            throw bad("endpoint must be an https URL of at most " + PushSubscription.MAX_ENDPOINT + " characters");
        try {
            URI u = URI.create(s);
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || u.getRawUserInfo() != null)
                throw bad("endpoint must be an https URL of at most " + PushSubscription.MAX_ENDPOINT + " characters");
        } catch (IllegalArgumentException e) {
            throw bad("endpoint must be an https URL of at most " + PushSubscription.MAX_ENDPOINT + " characters");
        }
        return s;
    }

    /** Validates base64url text decoding to the exact byte length; returns it normalised (unpadded). */
    private static String key(Object v, String field, int bytes) {
        if (!(v instanceof String s) || s.isBlank() || s.length() > 200) throw bad(field + " must be base64url text");
        try {
            byte[] raw = Base64Url.decode(s.trim());
            if (raw.length != bytes) throw bad(field + " must decode to " + bytes + " bytes");
            return Base64Url.encode(raw);
        } catch (IllegalArgumentException e) {
            throw bad(field + " must be base64url text");
        }
    }

    private static ResponseStatusException bad(String msg) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}