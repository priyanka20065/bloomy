package com.bloomly.web;

import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.ArrayList;
import java.util.HashMap;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api/records")
public class RecordController {

    private static final Pattern TYPE = Pattern.compile("^[a-z][a-z0-9_]{1,39}$");

    private static final int MAX_DATA_BYTES = 256 * 1024;

    private final RecRepository repo;
    private final ObjectMapper mapper;
    private final CareIntegrity careIntegrity;

    public RecordController(RecRepository repo, ObjectMapper mapper, CareIntegrity careIntegrity) {
        this.repo = repo;
        this.mapper = mapper;
        this.careIntegrity = careIntegrity;
    }

    private Map<String, Object> checkedData(
            UUID userId,
            String type,
            LocalDate date,
            Map<String, Object> data,
            UUID currentRecordId,
            Integer utcOffsetMinutes) {
        if (data == null) data = new HashMap<>();
        try {
            if (mapper.writeValueAsBytes(data).length > MAX_DATA_BYTES) {
                throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Record data is too large (max 256KB)");
            }
        } catch (JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid record data");
        }
        RecordRules.check(type, date, data);
        if (CareRules.handles(type)) {
            careIntegrity.validate(userId, type, date, data, currentRecordId, utcOffsetMinutes);
        }
        return data;
    }

    private static Integer utcOffsetMinutes(String value) {
        if (value == null) return null;
        try {
            int minutes = Integer.parseInt(value);
            TimeConfig.validatedOffsetMinutes(minutes);
            return minutes;
        } catch (IllegalArgumentException error) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    CareIntegrity.OFFSET_HEADER + " must be a whole number from -840 through 840");
        }
    }

    private static String type(String t) {
        if (!TYPE.matcher(t).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid record type");
        }
        return t;
    }

    @GetMapping("/{type}")
    public List<Dto.RecordView> list(Authentication auth, @PathVariable String type,
                                     @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                     @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        UUID uid = MeController.uid(auth);
        type(type);
        List<Rec> found = from == null && to == null
                ? repo.findByUserIdAndTypeOrderByRecordDateDescCreatedAtDesc(uid, type)
                : repo.findByUserIdAndTypeAndRecordDateBetweenOrderByRecordDateDescCreatedAtDesc(uid, type,
                        from == null ? LocalDate.of(1, 1, 1) : from, to == null ? LocalDate.of(9999, 12, 31) : to);
        return found.stream().map(Dto.RecordView::of).toList();
    }

    /** Create. If clientId already exists for this user the existing record is returned (idempotent). */
    @PostMapping("/{type}")
    public Dto.RecordView create(
            Authentication auth,
            @PathVariable String type,
            @RequestHeader(value = CareIntegrity.OFFSET_HEADER, required = false) String utcOffsetHeader,
            @Valid @RequestBody Dto.RecordIn in) {
        UUID userId = MeController.uid(auth);
        Integer utcOffsetMinutes = utcOffsetMinutes(utcOffsetHeader);
        String checkedType = type(type);
        return Dto.RecordView.of(upsertNew(
                userId,
                checkedType,
                in.clientId(),
                in.date(),
                checkedData(userId, checkedType, in.date(), in.data(), null, utcOffsetMinutes)));
    }

    @PutMapping("/{type}/{id}")
    @Transactional
    public Dto.RecordView update(
            Authentication auth,
            @PathVariable String type,
            @PathVariable UUID id,
            @RequestHeader(value = CareIntegrity.OFFSET_HEADER, required = false) String utcOffsetHeader,
            @Valid @RequestBody Dto.RecordIn in) {
        UUID userId = MeController.uid(auth);
        Integer utcOffsetMinutes = utcOffsetMinutes(utcOffsetHeader);
        Rec r = repo.findByIdAndUserId(id, userId)
                .filter(x -> x.getType().equals(type))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Record not found"));
        r.setData(checkedData(userId, type, in.date(), in.data(), r.getId(), utcOffsetMinutes));
        r.setRecordDate(in.date());
        return Dto.RecordView.of(repo.save(r));
    }

    @DeleteMapping("/{type}/{id}")
    @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Authentication auth, @PathVariable String type, @PathVariable UUID id) {
        UUID userId = MeController.uid(auth);
        Rec r = repo.findByIdAndUserId(id, userId)
                .filter(x -> x.getType().equals(type))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Record not found"));
        if ("medicine".equals(r.getType()) || "vault_item".equals(r.getType())) {
            careIntegrity.deleteOwnedRecord(userId, r);
        } else {
            repo.delete(r);
        }
    }

    /** Not transactional on purpose: each item commits alone so a clientId race can be recovered. Batch endpoint used when the app comes back online. Safe to retry: duplicates are collapsed by clientId. */
    @PostMapping("/sync")
    public Dto.SyncResponse sync(
            Authentication auth,
            @RequestHeader(value = CareIntegrity.OFFSET_HEADER, required = false) String utcOffsetHeader,
            @Valid @RequestBody Dto.SyncRequest req) {
        UUID uid = MeController.uid(auth);
        Integer utcOffsetMinutes = utcOffsetMinutes(utcOffsetHeader);
        List<Dto.RecordView> out = new ArrayList<>();
        if (req.items() != null) {
            for (Dto.SyncItem it : req.items()) {
                String checkedType = type(it.type());
                out.add(Dto.RecordView.of(upsertNew(
                        uid,
                        checkedType,
                        it.clientId(),
                        it.date(),
                        checkedData(uid, checkedType, it.date(), it.data(), null, utcOffsetMinutes))));
            }
        }
        return new Dto.SyncResponse(out);
    }

    private Rec upsertNew(UUID uid, String type, String clientId, java.time.LocalDate date,
                          java.util.Map<String, Object> data) {
        if (clientId != null && !clientId.isBlank()) {
            var existing = repo.findByUserIdAndClientId(uid, clientId);
            if (existing.isPresent()) return existing.get();
        }
        Rec r = new Rec();
        r.setUserId(uid);
        r.setType(type);
        r.setClientId(clientId == null || clientId.isBlank() ? null : clientId);
        r.setRecordDate(date);
        r.setData(data);
        try {
            return repo.saveAndFlush(r);
        } catch (DataIntegrityViolationException e) {
            // Concurrent request with the same clientId won the unique (userId, clientId) race.
            if (r.getClientId() == null) throw e;
            return repo.findByUserIdAndClientId(uid, r.getClientId()).orElseThrow(() -> e);
        }
    }
}


