package com.bloomly.web;

import com.bloomly.ai.ScanRateLimiter;
import com.bloomly.domain.AppUser;
import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentMeta;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.files.AttachmentStorage;
import com.bloomly.files.FileCrypto;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import com.bloomly.domain.PartnerInvite;
import com.bloomly.domain.PartnerInviteRepository;
import com.bloomly.domain.PartnerLink;
import com.bloomly.domain.PartnerLinkRepository;
import com.bloomly.domain.PartnerMessage;
import com.bloomly.domain.PartnerMessageRepository;
import com.bloomly.domain.PartnerShare;
import com.bloomly.domain.PartnerShareRepository;
import com.bloomly.domain.PushOccurrenceRepository;
import com.bloomly.domain.PushSubscription;
import com.bloomly.domain.PushSubscriptionRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.bloomly.domain.UserRepository;
import com.bloomly.push.WebPushSender;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Partner link, per-category sharing, the partner view, partner-added tasks and short messages.
 * Nothing here logs message text or shared data. Medicines, medical history, vault, labs, notes and
 * everything not listed in {@link #view} stay private because they are never read by this class.
 */
@RestController
@RequestMapping("/api/partner")
public class PartnerController {
    static final String CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    static final int CODE_LENGTH = 8;
    static final Duration INVITE_TTL = Duration.ofHours(24);
    static final int MAX_AUDIO_SEC = 180;
    static final int MAX_VIEW_DAYS = 31;
    static final int MAX_VIEW_TASKS = 500;
    static final int MAX_DATA_BYTES = 256 * 1024;
    static final int DEFAULT_WATER_GOAL_ML = 2200;
    static final int DEFAULT_STEPS_GOAL = 7000;
    static final String PUSH_TYPE = "partner";
    static final String PUSH_ROUTE = "/life/partner";
    static final String PUSH_TAG = "bloomly-partner-message";
    /** Score 1 (low) to 5 (high) per mood id. */
    static final Map<String, Integer> MOOD_SCORE = Map.of(
            "happy", 5, "excited", 5, "calm", 4, "okay", 3, "tired", 2,
            "sad", 2, "anxious", 2, "stressed", 1, "irritated", 1);

    private static final Logger log = LoggerFactory.getLogger(PartnerController.class);
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ExecutorService PUSH = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "partner-push");
        t.setDaemon(true);
        return t;
    });

    public record AcceptRequest(Object code) {}
    public record ShareRequest(Object mood, Object moodNotes, Object cycle, Object water, Object steps, Object tasks) {}
    public record MessageRequest(Object text, Object attachmentId, Object durationSec) {}
    public record ThemeRequest(Object theme) {}

    private final UserRepository users;
    private final RecRepository recs;
    private final PartnerInviteRepository invites;
    private final PartnerLinkRepository links;
    private final PartnerShareRepository shares;
    private final PartnerMessageRepository messages;
    private final PartnerCleanup cleanup;
    private final PartnerFailureLimiter failures;
    private final ScanRateLimiter messageLimiter;
    private final PushSubscriptionRepository subscriptions;
    private final PushOccurrenceRepository occurrences;
    private final WebPushSender sender;
    private final ObjectMapper mapper;
    private final AttachmentRepository attachments;
    private final FileCrypto crypto;
    private final AttachmentStorage storage;

    public PartnerController(UserRepository users, RecRepository recs, PartnerInviteRepository invites,
                             PartnerLinkRepository links, PartnerShareRepository shares,
                             PartnerMessageRepository messages, PartnerCleanup cleanup,
                             PartnerFailureLimiter failures,
                             @Qualifier("partnerMessageLimiter") ScanRateLimiter messageLimiter,
                             PushSubscriptionRepository subscriptions, PushOccurrenceRepository occurrences,
                             WebPushSender sender, ObjectMapper mapper,
                             AttachmentRepository attachments, FileCrypto crypto, AttachmentStorage storage) {
        this.storage = storage;
        this.attachments = attachments;
        this.crypto = crypto;
        this.users = users;
        this.recs = recs;
        this.invites = invites;
        this.links = links;
        this.shares = shares;
        this.messages = messages;
        this.cleanup = cleanup;
        this.failures = failures;
        this.messageLimiter = messageLimiter;
        this.subscriptions = subscriptions;
        this.occurrences = occurrences;
        this.sender = sender;
        this.mapper = mapper;
    }

    // ---- link ----------------------------------------------------------------------------------------------

    @GetMapping
    public Map<String, Object> state(Authentication auth) {
        UUID me = MeController.uid(auth);
        return stateFor(me);
    }

    private Map<String, Object> stateFor(UUID me) {
        Map<String, Object> out = new LinkedHashMap<>();
        PartnerLink link = links.findByUser(me).orElse(null);
        if (link == null) {
            out.put("linked", false);
            invites.findByOwnerId(me).filter(i -> i.getExpiresAt().isAfter(Instant.now()))
                    .ifPresent(i -> out.put("invite", inviteView(i)));
            return out;
        }
        UUID other = link.other(me);
        out.put("linked", true);
        out.put("partner", Map.of("name", displayName(other)));
        out.put("myShare", shareView(shareOf(link, me), isMale(me)));
        out.put("theirShare", shareView(shareOf(link, other), isMale(other)));
        out.put("unread", messages.countUnread(link.getId(), me));
        out.put("myTheme", shareOf(link, me).getTheme());
        return out;
    }

    @PostMapping("/invite")
    @Transactional
    public Map<String, Object> invite(Authentication auth) {
        UUID me = MeController.uid(auth);
        if (links.findByUser(me).isPresent()) throw status(HttpStatus.CONFLICT, "You are already linked to a partner");
        invites.deleteAllByOwner(me);
        String code = newCode();
        PartnerInvite inv = new PartnerInvite();
        inv.setCode(code);
        inv.setOwnerId(me);
        inv.setExpiresAt(Instant.now().plus(INVITE_TTL).truncatedTo(ChronoUnit.MILLIS));
        invites.saveAndFlush(inv);
        return inviteView(inv);
    }

    @PostMapping("/accept")
    @Transactional
    public Map<String, Object> accept(Authentication auth, @RequestBody AcceptRequest req) {
        UUID me = MeController.uid(auth);
        if (failures.blocked(me)) {
            throw status(HttpStatus.TOO_MANY_REQUESTS, "Too many wrong codes. Please try again later.");
        }
        if (links.findByUser(me).isPresent()) throw status(HttpStatus.CONFLICT, "You are already linked to a partner");
        String code = req.code() instanceof String s ? s.trim().toUpperCase(java.util.Locale.ROOT) : "";
        PartnerInvite inv = code.length() == CODE_LENGTH ? invites.findByCode(code).orElse(null) : null;
        // Compare even when nothing was found so the work done does not reveal whether a code exists.
        byte[] expected = (inv == null ? "XXXXXXXX" : inv.getCode()).getBytes(StandardCharsets.UTF_8);
        boolean same = MessageDigest.isEqual(expected, code.getBytes(StandardCharsets.UTF_8));
        if (inv == null || !same || !inv.getExpiresAt().isAfter(Instant.now())) {
            failures.recordFailure(me);
            throw status(HttpStatus.BAD_REQUEST, "That code is not valid or has expired");
        }
        UUID owner = inv.getOwnerId();
        if (owner.equals(me)) throw status(HttpStatus.BAD_REQUEST, "That is your own invite code");
        if (links.findByUser(owner).isPresent()) {
            throw status(HttpStatus.CONFLICT, "That person is already linked to a partner");
        }
        PartnerLink link = new PartnerLink();
        link.setUserA(owner);
        link.setUserB(me);
        links.saveAndFlush(link);
        shares.save(new PartnerShare(owner, link.getId()));
        shares.save(new PartnerShare(me, link.getId()));
        invites.deleteAllByOwner(owner);
        invites.deleteAllByOwner(me);
        return stateFor(me);
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unlink(Authentication auth) {
        UUID me = MeController.uid(auth);
        if (!cleanup.removeAllFor(me)) throw status(HttpStatus.NOT_FOUND, NOT_LINKED);
    }

    // ---- sharing -------------------------------------------------------------------------------------------

    @PutMapping("/share")
    @Transactional
    public Map<String, Object> updateShare(Authentication auth, @RequestBody ShareRequest req) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        boolean mood = flag(req.mood(), "mood");
        boolean moodNotes = flag(req.moodNotes(), "moodNotes");
        boolean cycle = flag(req.cycle(), "cycle");
        boolean water = flag(req.water(), "water");
        boolean steps = flag(req.steps(), "steps");
        boolean tasks = flag(req.tasks(), "tasks");
        if (moodNotes && !mood) throw status(HttpStatus.BAD_REQUEST, "moodNotes requires mood to be on");
        boolean male = isMale(me);
        PartnerShare s = shareOf(link, me);
        s.setMood(mood);
        s.setMoodNotes(moodNotes);
        s.setCycle(cycle && !male);
        s.setWater(water);
        s.setSteps(steps);
        s.setTasks(tasks);
        shares.save(s);
        return shareView(s, male);
    }

    // ---- partner view --------------------------------------------------------------------------------------

    @GetMapping("/view")
    public Map<String, Object> view(Authentication auth,
                                    @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                    @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        if (to.isBefore(from)) throw status(HttpStatus.BAD_REQUEST, "to must not be before from");
        if (java.time.temporal.ChronoUnit.DAYS.between(from, to) + 1 > MAX_VIEW_DAYS) {
            throw status(HttpStatus.BAD_REQUEST, "The range can be at most " + MAX_VIEW_DAYS + " days");
        }
        UUID other = link.other(me);
        AppUser owner = users.findById(other).orElseThrow(() -> status(HttpStatus.NOT_FOUND, NOT_LINKED));
        PartnerShare s = shareOf(link, other);
        Map<String, Object> profile = owner.getProfile() == null ? Map.of() : owner.getProfile();
        Map<String, Object> out = new LinkedHashMap<>();
        if (s.isMood()) out.put("mood", moodView(other, from, to, s.isMoodNotes()));
        if (s.isCycle() && !"male".equals(profile.get("sex"))) out.put("cycle", cycleView(other, profile, from, to));
        if (s.isWater()) out.put("water", waterView(other, profile, from, to));
        if (s.isSteps()) out.put("steps", stepsView(other, profile, from, to));
        if (s.isTasks()) out.put("tasks", tasksView(other, from, to));
        return out;
    }

    private List<Map<String, Object>> moodView(UUID owner, LocalDate from, LocalDate to, boolean notes) {
        List<Rec> list = new ArrayList<>(recs.findByUserIdAndTypeAndRecordDateBetweenOrderByRecordDateDescCreatedAtDesc(
                owner, "mood_log", from, to));
        list.sort(Comparator.comparing(Rec::getRecordDate).thenComparing(Rec::getCreatedAt));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Rec r : list) {
            Object mood = r.getData().get("mood");
            if (!(mood instanceof String id) || !MOOD_SCORE.containsKey(id)) continue;
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("date", r.getRecordDate().toString());
            e.put("time", r.getData().get("time") instanceof String t ? t : null);
            e.put("mood", id);
            e.put("score", MOOD_SCORE.get(id));
            if (notes && r.getData().get("note") instanceof String n && !n.isBlank()) e.put("note", n);
            out.add(e);
        }
        return out;
    }

    private Map<String, Object> cycleView(UUID owner, Map<String, Object> profile, LocalDate from, LocalDate to) {
        List<Rec> all = recs.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(owner, "period");
        List<Map<String, Object>> periods = new ArrayList<>();
        String latestStart = null;
        for (Rec r : all) {
            LocalDate start = parseDate(r.getData().get("start"));
            if (start == null || start.isAfter(to)) continue;
            LocalDate end = parseDate(r.getData().get("end"));
            if (latestStart == null || start.toString().compareTo(latestStart) > 0) latestStart = start.toString();
            LocalDate last = end == null ? start : end;
            if (last.isBefore(from)) continue;
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("start", start.toString());
            p.put("end", end == null ? null : end.toString());
            periods.add(p);
        }
        periods.sort(Comparator.comparing(p -> (String) p.get("start")));
        List<Map<String, Object>> logs = new ArrayList<>();
        List<Rec> cl = new ArrayList<>(recs.findByUserIdAndTypeAndRecordDateBetweenOrderByRecordDateDescCreatedAtDesc(
                owner, "cycle_log", from, to));
        cl.sort(Comparator.comparing(Rec::getRecordDate).thenComparing(Rec::getCreatedAt));
        for (Rec r : cl) {
            Map<String, Object> l = new LinkedHashMap<>();
            l.put("date", r.getRecordDate().toString());
            l.put("flow", r.getData().get("flow") instanceof String f ? f : null);
            logs.add(l);
        }
        if (latestStart == null && profile.get("lastPeriodStart") instanceof String s && parseDate(s) != null) {
            LocalDate d = parseDate(s);
            if (!d.isAfter(to)) latestStart = d.toString();
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("lastPeriodStart", latestStart);
        out.put("cycleLength", intIn(profile.get("cycleLength"), 15, 60));
        out.put("periodLength", intIn(profile.get("periodLength"), 1, 15));
        out.put("periods", periods);
        out.put("logs", logs);
        return out;
    }

    private Map<String, Object> waterView(UUID owner, Map<String, Object> profile, LocalDate from, LocalDate to) {
        TreeMap<String, Long> perDay = new TreeMap<>();
        for (Rec r : recs.findByUserIdAndTypeAndRecordDateBetweenOrderByRecordDateDescCreatedAtDesc(owner, "water", from, to)) {
            if (r.getData().get("ml") instanceof Number n) perDay.merge(r.getRecordDate().toString(), Math.round(n.doubleValue()), Long::sum);
        }
        List<Map<String, Object>> days = new ArrayList<>();
        perDay.forEach((d, ml) -> days.add(Map.of("date", d, "ml", ml)));
        Integer goal = intIn(profile.get("waterGoalMl"), 500, 6000);
        return Map.of("goalMl", goal == null ? DEFAULT_WATER_GOAL_ML : goal, "days", days);
    }

    private Map<String, Object> stepsView(UUID owner, Map<String, Object> profile, LocalDate from, LocalDate to) {
        TreeMap<String, Long> perDay = new TreeMap<>();
        // Newest first: the latest record of a day wins.
        for (Rec r : recs.findByUserIdAndTypeAndRecordDateBetweenOrderByRecordDateDescCreatedAtDesc(owner, "steps_log", from, to)) {
            if (r.getData().get("steps") instanceof Number n) perDay.putIfAbsent(r.getRecordDate().toString(), Math.round(n.doubleValue()));
        }
        List<Map<String, Object>> days = new ArrayList<>();
        perDay.forEach((d, steps) -> days.add(Map.of("date", d, "steps", steps)));
        Integer goal = null;
        if (profile.get("activityGoals") instanceof Map<?, ?> g) goal = intIn(g.get("stepsPerDay"), 1000, 50000);
        return Map.of("goal", goal == null ? DEFAULT_STEPS_GOAL : goal, "days", days);
    }

    /** Tasks due in the window, undated tasks, and unfinished tasks from before the window. */
    private List<Dto.RecordView> tasksView(UUID owner, LocalDate from, LocalDate to) {
        List<Dto.RecordView> out = new ArrayList<>();
        for (Rec r : recs.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(owner, "task")) {
            LocalDate d = r.getRecordDate();
            boolean done = Boolean.TRUE.equals(r.getData().get("done"));
            boolean show = d == null || (!d.isBefore(from) && !d.isAfter(to)) || (d.isBefore(from) && !done);
            if (show) out.add(Dto.RecordView.of(r));
            if (out.size() >= MAX_VIEW_TASKS) break;
        }
        return out;
    }

    // ---- partner tasks -------------------------------------------------------------------------------------

    @PostMapping("/tasks")
    @ResponseStatus(HttpStatus.CREATED)
    public Dto.RecordView createTask(Authentication auth, @Valid @RequestBody Dto.RecordIn in) {
        UUID owner = taskOwner(auth);
        Map<String, Object> data = taskData(in.data() == null ? new HashMap<>() : new HashMap<>(in.data()), in.date());
        Rec r = new Rec();
        r.setUserId(owner);
        r.setType("task");
        r.setRecordDate(in.date());
        r.setData(data);
        return Dto.RecordView.of(recs.save(r));
    }

    @PatchMapping("/tasks/{id}")
    @Transactional
    public Dto.RecordView patchTask(Authentication auth, @PathVariable UUID id, @RequestBody Map<String, Object> body) {
        UUID owner = taskOwner(auth);
        Rec r = partnerTask(owner, id);
        LocalDate date = r.getRecordDate();
        if (body.containsKey("date")) {
            Object d = body.get("date");
            if (d == null) date = null;
            else if (d instanceof String s) {
                try {
                    date = LocalDate.parse(s);
                } catch (DateTimeParseException e) {
                    throw status(HttpStatus.BAD_REQUEST, "date must be an ISO date (YYYY-MM-DD)");
                }
            } else throw status(HttpStatus.BAD_REQUEST, "date must be an ISO date (YYYY-MM-DD)");
        }
        Map<String, Object> merged = new HashMap<>(r.getData());
        Object patch = body.get("data");
        if (patch != null) {
            if (!(patch instanceof Map<?, ?> pm)) throw status(HttpStatus.BAD_REQUEST, "data has an invalid type or format");
            pm.forEach((k, v) -> {
                if (!(k instanceof String key)) return;
                if (v == null) merged.remove(key);
                else merged.put(key, v);
            });
        }
        r.setData(taskData(merged, date));
        r.setRecordDate(date);
        return Dto.RecordView.of(recs.save(r));
    }

    @DeleteMapping("/tasks/{id}")
    @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteTask(Authentication auth, @PathVariable UUID id) {
        UUID owner = taskOwner(auth);
        recs.delete(partnerTask(owner, id));
    }

    /** The partner whose tasks the caller may change; 403 unless that partner switched task sharing on. */
    private UUID taskOwner(Authentication auth) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        UUID other = link.other(me);
        if (!shareOf(link, other).isTasks()) {
            throw status(HttpStatus.FORBIDDEN, "Your partner has not allowed you to change their tasks");
        }
        return other;
    }

    private Rec partnerTask(UUID owner, UUID id) {
        return recs.findByIdAndUserId(id, owner)
                .filter(r -> "task".equals(r.getType()) && "partner".equals(r.getData().get("addedBy")))
                .orElseThrow(() -> status(HttpStatus.NOT_FOUND, "Task not found"));
    }

    private Map<String, Object> taskData(Map<String, Object> data, LocalDate date) {
        data.put("addedBy", "partner");
        try {
            if (mapper.writeValueAsBytes(data).length > MAX_DATA_BYTES) {
                throw status(HttpStatus.PAYLOAD_TOO_LARGE, "Task data is too large (max 256KB)");
            }
        } catch (JsonProcessingException e) {
            throw status(HttpStatus.BAD_REQUEST, "Invalid task data");
        }
        RecordRules.check("task", date, data);
        return data;
    }

    // ---- messages ------------------------------------------------------------------------------------------

    @GetMapping("/messages")
    public List<Map<String, Object>> listMessages(Authentication auth, @RequestParam(required = false) String after) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        List<PartnerMessage> found;
        if (after == null || after.isBlank()) {
            found = messages.findTop100ByLinkIdOrderByCreatedAtDesc(link.getId());
        } else {
            Instant at;
            try {
                at = Instant.parse(after.trim());
            } catch (DateTimeParseException e) {
                throw status(HttpStatus.BAD_REQUEST, "after must be an ISO-8601 instant");
            }
            found = messages.findTop100ByLinkIdAndCreatedAtAfterOrderByCreatedAtDesc(link.getId(), at);
        }
        List<PartnerMessage> ordered = new ArrayList<>(found);
        Collections.reverse(ordered);
        return ordered.stream().map(m -> messageView(m, me)).toList();
    }

    @PostMapping("/messages")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> sendMessage(Authentication auth, @RequestBody MessageRequest req) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        PartnerMessage m = new PartnerMessage();
        if (req.attachmentId() == null) {
            if (!(req.text() instanceof String raw) || raw.trim().isEmpty() || raw.trim().length() > PartnerMessage.MAX_TEXT) {
                throw status(HttpStatus.BAD_REQUEST, "text must be 1 to " + PartnerMessage.MAX_TEXT + " characters");
            }
            if (req.durationSec() != null) throw status(HttpStatus.BAD_REQUEST, "durationSec needs an audio attachment");
            m.setText(raw.trim());
        } else {
            String caption = "";
            if (req.text() != null) {
                if (!(req.text() instanceof String raw) || raw.trim().length() > PartnerMessage.MAX_TEXT) {
                    throw status(HttpStatus.BAD_REQUEST, "text must be at most " + PartnerMessage.MAX_TEXT + " characters");
                }
                caption = raw.trim();
            }
            UUID attachmentId;
            try {
                attachmentId = req.attachmentId() instanceof String s ? UUID.fromString(s.trim()) : null;
            } catch (IllegalArgumentException e) {
                attachmentId = null;
            }
            if (attachmentId == null) throw status(HttpStatus.BAD_REQUEST, "attachmentId must be a file id");
            AttachmentMeta file = attachments.findMetaByIdAndUserId(attachmentId, me)
                    .filter(a -> "partner".equals(a.getPurpose()))
                    .orElseThrow(() -> status(HttpStatus.BAD_REQUEST, "attachmentId must be one of your partner files"));
            if (messages.existsByAttachmentId(attachmentId)) {
                throw status(HttpStatus.CONFLICT, "That file is already used by a message");
            }
            String type = file.getContentType();
            if (type.startsWith("image/")) {
                m.setKind("photo");
            } else if (type.startsWith("audio/")) {
                m.setKind("audio");
                if (!(req.durationSec() instanceof Integer || req.durationSec() instanceof Long)
                        || ((Number) req.durationSec()).longValue() < 1 || ((Number) req.durationSec()).longValue() > MAX_AUDIO_SEC) {
                    throw status(HttpStatus.BAD_REQUEST, "durationSec must be a whole number from 1 to " + MAX_AUDIO_SEC);
                }
                m.setDurationSec(((Number) req.durationSec()).intValue());
            } else {
                throw status(HttpStatus.BAD_REQUEST, "That file type cannot be sent");
            }
            m.setAttachmentId(attachmentId);
            m.setText(caption);
        }
        if (!messageLimiter.tryAcquire(me)) {
            throw status(HttpStatus.TOO_MANY_REQUESTS, "You have sent a lot of messages recently. Please try again later.");
        }
        m.setLinkId(link.getId());
        m.setSenderId(me);
        messages.save(m);
        notifyPartner(link.other(me));
        return messageView(m, me);
    }

    @PostMapping("/messages/read")
    @Transactional
    public Map<String, Object> markRead(Authentication auth) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        return Map.of("marked", messages.markRead(link.getId(), me, Instant.now()));
    }

    /** Fire-and-forget Web Push with a fixed payload (type, route, tag); never any message text. */
    private void notifyPartner(UUID recipient) {
        List<PushSubscription> targets = subscriptions.findByUserId(recipient);
        if (targets.isEmpty()) return;
        PUSH.execute(() -> {
            try {
                for (PushSubscription s : targets) {
                    int code = sender.send(s, PUSH_TYPE, PUSH_ROUTE, PUSH_TAG);
                    if (code == 404 || code == 410) {
                        occurrences.deleteAllBySubscription(s.getId());
                        subscriptions.deleteById(s.getId());
                    }
                }
            } catch (RuntimeException e) {
                log.warn("Partner push failed: {}", e.getClass().getSimpleName());
            }
        });
    }

    /** Streams a message attachment, only for the caller's current link; 404 for anything else. */
    @GetMapping("/files/{id}")
    public ResponseEntity<byte[]> messageFile(Authentication auth, @PathVariable UUID id) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        if (!messages.existsByLinkIdAndAttachmentId(link.getId(), id)) throw status(HttpStatus.NOT_FOUND, "File not found");
        Attachment a = attachments.findById(id).orElseThrow(() -> status(HttpStatus.NOT_FOUND, "File not found"));
        byte[] plain = crypto.decrypt(a.getId(), a.getIv(), storage.read(a));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(a.getContentType()))
                .cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(a.getOriginalName(), StandardCharsets.UTF_8).build().toString())
                .body(plain);
    }

    @PutMapping("/theme")
    @Transactional
    public Map<String, Object> updateTheme(Authentication auth, @RequestBody ThemeRequest req) {
        UUID me = MeController.uid(auth);
        PartnerLink link = linkOf(me);
        if (!(req.theme() instanceof String t) || !PartnerShare.THEMES.contains(t)) {
            throw status(HttpStatus.BAD_REQUEST, "theme must be one of " + new java.util.TreeSet<>(PartnerShare.THEMES));
        }
        PartnerShare s = shareOf(link, me);
        s.setTheme(t);
        shares.save(s);
        return Map.of("theme", t);
    }

    private Map<String, Object> messageView(PartnerMessage m, UUID me) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("id", m.getId());
        v.put("mine", m.getSenderId().equals(me));
        v.put("text", m.getText());
        v.put("kind", m.getKind());
        v.put("attachmentId", m.getAttachmentId());
        v.put("contentType", m.getAttachmentId() == null ? null
                : attachments.findMetaById(m.getAttachmentId()).map(AttachmentMeta::getContentType).orElse(null));
        v.put("durationSec", m.getDurationSec());
        v.put("createdAt", m.getCreatedAt());
        v.put("readAt", m.getReadAt());
        return v;
    }

    // ---- helpers -------------------------------------------------------------------------------------------

    private static final String NOT_LINKED = "You are not linked to a partner";

    private PartnerLink linkOf(UUID me) {
        return links.findByUser(me).orElseThrow(() -> status(HttpStatus.NOT_FOUND, NOT_LINKED));
    }

    private PartnerShare shareOf(PartnerLink link, UUID owner) {
        return shares.findById(owner).orElseGet(() -> new PartnerShare(owner, link.getId()));
    }

    private Map<String, Object> shareView(PartnerShare s, boolean male) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("mood", s.isMood());
        v.put("moodNotes", s.isMood() && s.isMoodNotes());
        v.put("cycle", s.isCycle() && !male);
        v.put("water", s.isWater());
        v.put("steps", s.isSteps());
        v.put("tasks", s.isTasks());
        return v;
    }

    private boolean isMale(UUID user) {
        return users.findById(user).map(u -> u.getProfile() != null && "male".equals(u.getProfile().get("sex"))).orElse(false);
    }

    private String displayName(UUID user) {
        AppUser u = users.findById(user).orElse(null);
        if (u == null) return "Partner";
        if (u.getProfile() != null && u.getProfile().get("name") instanceof String n && !n.isBlank()) return n.trim();
        if (u.getName() != null && !u.getName().isBlank()) return u.getName().trim();
        String email = u.getEmail() == null ? "" : u.getEmail();
        int at = email.indexOf('@');
        String local = at > 0 ? email.substring(0, at) : email;
        return local.isBlank() ? "Partner" : local;
    }

    private static Map<String, Object> inviteView(PartnerInvite i) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("code", i.getCode());
        v.put("expiresAt", i.getExpiresAt());
        return v;
    }

    private String newCode() {
        for (int attempt = 0; attempt < 10; attempt++) {
            StringBuilder b = new StringBuilder(CODE_LENGTH);
            for (int i = 0; i < CODE_LENGTH; i++) b.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
            String code = b.toString();
            if (invites.findByCode(code).isEmpty()) return code;
        }
        throw status(HttpStatus.INTERNAL_SERVER_ERROR, "Could not create a code. Please try again.");
    }

    private static boolean flag(Object v, String name) {
        if (v instanceof Boolean b) return b;
        throw status(HttpStatus.BAD_REQUEST, name + " must be true or false");
    }

    private static LocalDate parseDate(Object v) {
        if (!(v instanceof String s)) return null;
        try {
            return LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    private static Integer intIn(Object v, int min, int max) {
        if (v instanceof Number n && n.doubleValue() == Math.rint(n.doubleValue())) {
            int i = n.intValue();
            if (i >= min && i <= max) return i;
        }
        return null;
    }

    private static ResponseStatusException status(HttpStatus s, String msg) {
        return new ResponseStatusException(s, msg);
    }
}
