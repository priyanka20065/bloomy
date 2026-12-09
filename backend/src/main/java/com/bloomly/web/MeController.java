package com.bloomly.web;

import com.bloomly.domain.AppUser;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.RecRepository;
import com.bloomly.domain.UserRepository;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api")
public class MeController {

    private final UserRepository users;
    private final RecRepository records;
    private final ObjectMapper mapper;
    private final AttachmentRepository attachments;
    private final com.bloomly.files.AttachmentStorage attachmentStorage;

    private final com.bloomly.domain.FeedbackRepository feedback;
    private final com.bloomly.domain.PushSubscriptionRepository pushSubscriptions;
    private final com.bloomly.domain.PushOccurrenceRepository pushOccurrences;
    private final PartnerCleanup partnerCleanup;
    private final PartnerLockService partnerLock;

    public MeController(UserRepository users, RecRepository records, ObjectMapper mapper, AttachmentRepository attachments,
                        com.bloomly.domain.FeedbackRepository feedback,
                        com.bloomly.domain.PushSubscriptionRepository pushSubscriptions,
                        com.bloomly.domain.PushOccurrenceRepository pushOccurrences,
                        PartnerCleanup partnerCleanup, PartnerLockService partnerLock,
                        com.bloomly.files.AttachmentStorage attachmentStorage) {
        this.attachmentStorage = attachmentStorage;
        this.partnerCleanup = partnerCleanup;
        this.partnerLock = partnerLock;
        this.pushSubscriptions = pushSubscriptions;
        this.pushOccurrences = pushOccurrences;
        this.attachments = attachments;
        this.feedback = feedback;
        this.users = users;
        this.records = records;
        this.mapper = mapper;
    }

    static UUID uid(Authentication auth) {
        return (UUID) auth.getPrincipal();
    }

    private AppUser load(Authentication auth) {
        return users.findById(uid(auth))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Account no longer exists"));
    }

    @GetMapping("/health")
    public Map<String, String> health() {
        return Map.of("status", "ok");
    }

    @GetMapping("/me")
    public Dto.UserView me(Authentication auth) {
        return Dto.UserView.of(load(auth));
    }

    @PutMapping("/me")
    @Transactional
    public Dto.UserView update(Authentication auth, @Valid @RequestBody Dto.ProfileUpdate req) {
        AppUser u = load(auth);
        if (req.name() != null && !req.name().isBlank()) u.setName(req.name().trim());
        if (req.profile() != null) {
            ProfileRules.check(req.profile(), mapper);
            ProfileRules.checkTransition(u.getProfile(), req.profile());
            u.setProfile(req.profile());
        }
        return Dto.UserView.of(users.save(u));
    }

    /** Shallow merge: keys in the body replace existing keys; a null value removes the key. */
    @PatchMapping("/me/profile")
    @Transactional
    public Dto.UserView patchProfile(Authentication auth, @RequestBody Map<String, Object> patch) {
        AppUser u = load(auth);
        Map<String, Object> merged = new HashMap<>(u.getProfile() == null ? Map.of() : u.getProfile());
        patch.forEach((k, v) -> {
            if (v == null) merged.remove(k); else merged.put(k, v);
        });
        ProfileRules.check(merged, mapper);
        ProfileRules.checkTransition(u.getProfile(), merged);
        u.setProfile(merged);
        return Dto.UserView.of(users.save(u));
    }

    /** Data export: everything the user owns, as JSON. */
    @GetMapping("/export")
    public Map<String, Object> export(Authentication auth) {
        AppUser u = load(auth);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", Dto.UserView.of(u));
        out.put("records", records.findByUserIdOrderByCreatedAtAsc(u.getId()).stream().map(Dto.RecordView::of).toList());
        out.put("attachments", attachments.findByUserIdOrderByCreatedAtDesc(u.getId()).stream().map(com.bloomly.files.FilesController.FileView::of).toList());
        return out;
    }

    /** Delete account and all data. */
    @DeleteMapping("/me")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void delete(Authentication auth) {
        UUID id = uid(auth);
        partnerCleanup.removeAllFor(id);
        partnerLock.deleteAllFor(id);
        records.deleteAllByUser(id);
        attachmentStorage.deleteAllByUser(id);
        feedback.deleteAllByUser(id);
        pushOccurrences.deleteAllByUser(id);
        pushSubscriptions.deleteAllByUser(id);
        users.deleteById(id);
    }
}
