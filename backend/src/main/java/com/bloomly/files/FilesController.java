package com.bloomly.files;
import com.bloomly.ai.AiException;
import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentMeta;
import com.bloomly.domain.AttachmentRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
/** Encrypted per-user attachments. Reused by the Voice Diary (voice), Notes (note) and the Private Vault (vault). */
@RestController
@RequestMapping("/api/files")
public class FilesController {
    public record FileView(UUID id, String purpose, String contentType, long sizeBytes, String originalName, Instant createdAt) {
        public static FileView of(AttachmentMeta m) {
            return new FileView(m.getId(), m.getPurpose(), m.getContentType(), m.getSizeBytes(), m.getOriginalName(), m.getCreatedAt());
        }
    }
    private final AttachmentRepository repo;
    private final FileCrypto crypto;
    private final AttachmentStorage storage;
    private final long quota;
    public FilesController(AttachmentRepository repo, FileCrypto crypto, AttachmentStorage storage,
                           @Value("${bloomly.files.quota-bytes:262144000}") long quota) {
        this.repo = repo;
        this.crypto = crypto;
        this.storage = storage;
        this.quota = quota;
    }
    private static UUID uid(Authentication auth) {
        return (UUID) auth.getPrincipal();
    }
    /** shortcut: the quota check and the insert are not one transaction, so two parallel uploads can overshoot by one file; fine for a single-user app. */
    @PostMapping(consumes = "multipart/form-data")
    @ResponseStatus(HttpStatus.CREATED)
    public FileView upload(Authentication auth, @RequestParam("file") MultipartFile file,
                           @RequestParam(value = "purpose", required = false) String purpose) throws IOException {
        if (purpose == null || !FileTypes.PURPOSES.contains(purpose)) throw err(HttpStatus.BAD_REQUEST, "bad_purpose", "purpose must be one of note, vault, voice");
        if (file.isEmpty()) throw err(HttpStatus.BAD_REQUEST, "empty_file", "The file is empty");
        if (file.getSize() > FileTypes.maxBytes(purpose)) throw err(HttpStatus.PAYLOAD_TOO_LARGE, "too_large",
                "That file is too large (max " + (FileTypes.maxBytes(purpose) >> 20) + " MB)");
        String type = FileTypes.normalize(file.getContentType());
        if (!FileTypes.allowed(purpose, type)) throw err(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_type", "That file type is not allowed for " + purpose);
        byte[] plain = file.getBytes();
        if (!FileTypes.matchesMagic(plain, type)) throw err(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_type", "The file content does not match its type");
        UUID user = uid(auth);
        if (repo.totalBytes(user) + plain.length > quota) throw err(HttpStatus.PAYLOAD_TOO_LARGE, "quota_exceeded", "Your file storage is full");
        Attachment a = new Attachment();
        a.setUserId(user);
        a.setPurpose(purpose);
        a.setContentType(type);
        a.setOriginalName(safeName(file.getOriginalFilename()));
        a.setSizeBytes(plain.length);
        a.setSha256(sha256(plain));
        byte[] iv = crypto.newIv();
        a.setIv(iv);
        storage.store(a, crypto.encrypt(a.getId(), iv, plain)); // 503 storage_unavailable, nothing saved, when R2 rejects it
        try {
            repo.save(a);
        } catch (RuntimeException e) {
            storage.discard(a);
            throw e;
        }
        return new FileView(a.getId(), purpose, type, a.getSizeBytes(), a.getOriginalName(), a.getCreatedAt());
    }
    @GetMapping
    public List<FileView> list(Authentication auth, @RequestParam(value = "purpose", required = false) String purpose) {
        UUID user = uid(auth);
        if (purpose != null && !FileTypes.PURPOSES.contains(purpose)) throw err(HttpStatus.BAD_REQUEST, "bad_purpose", "purpose must be one of note, vault, voice");
        List<AttachmentMeta> found = purpose == null ? repo.findByUserIdOrderByCreatedAtDesc(user)
                : repo.findByUserIdAndPurposeOrderByCreatedAtDesc(user, purpose);
        return found.stream().map(FileView::of).toList();
    }
    @GetMapping("/{id}")
    public ResponseEntity<byte[]> download(Authentication auth, @PathVariable UUID id) {
        Attachment a = repo.findByIdAndUserId(id, uid(auth)).orElseThrow(FilesController::notFound);
        byte[] plain = crypto.decrypt(a.getId(), a.getIv(), storage.read(a));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(a.getContentType()))
                .cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(a.getOriginalName(), StandardCharsets.UTF_8).build().toString())
                .body(plain);
    }
    @DeleteMapping("/{id}")
    @org.springframework.transaction.annotation.Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Authentication auth, @PathVariable UUID id) {
        if (storage.deleteOwned(id, uid(auth)) == 0) throw notFound();
    }
    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "File not found");
    }
    private static AiException err(HttpStatus s, String code, String msg) {
        return new AiException(s, code, msg);
    }
    /** Base name only, letters/digits/space and . _ - ( ) kept, everything else becomes _, at most 200 characters. */
    static String safeName(String original) {
        String n = original == null ? "" : original;
        n = n.substring(Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\')) + 1);
        n = n.replaceAll("[^\\p{L}\\p{N} ._()-]", "_").trim();
        if (n.length() > 200) n = n.substring(0, 200);
        return n.isEmpty() || n.chars().allMatch(c -> c == '.') ? "file" : n;
    }
    private static String sha256(byte[] b) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
