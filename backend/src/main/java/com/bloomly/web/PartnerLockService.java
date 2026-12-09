package com.bloomly.web;

import com.bloomly.domain.AppUser;
import com.bloomly.domain.PartnerLock;
import com.bloomly.domain.PartnerLockRepository;
import com.bloomly.domain.PartnerUnlock;
import com.bloomly.domain.PartnerUnlockRepository;
import com.bloomly.domain.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

/**
 * The Partner password and the unlock tokens that gate every other {@code /api/partner} endpoint.
 * Passwords and tokens are never logged; tokens are stored as SHA-256 hashes.
 */
@Service
public class PartnerLockService {
    public static final String HEADER = "X-Partner-Unlock";
    static final Duration TOKEN_TTL = Duration.ofMinutes(15);
    static final int MIN_LEN = 4;
    static final int MAX_LEN = 64;

    private static final SecureRandom RANDOM = new SecureRandom();

    public record Unlocked(String token, Instant expiresAt) {}

    private final PartnerLockRepository locks;
    private final PartnerUnlockRepository unlocks;
    private final UserRepository users;
    private final PasswordEncoder encoder;
    private final PartnerLockLimiter limiter;
    private final PartnerCleanup cleanup;

    public PartnerLockService(PartnerLockRepository locks, PartnerUnlockRepository unlocks, UserRepository users,
                              PasswordEncoder encoder, PartnerLockLimiter limiter, PartnerCleanup cleanup) {
        this.locks = locks;
        this.unlocks = unlocks;
        this.users = users;
        this.encoder = encoder;
        this.limiter = limiter;
        this.cleanup = cleanup;
    }

    public boolean hasPassword(UUID user) {
        return locks.existsById(user);
    }

    @Transactional
    public Unlocked set(UUID user, Object password) {
        String pw = checkNew(user, password);
        if (locks.existsById(user)) {
            throw new PartnerLockException(HttpStatus.CONFLICT, "partner_password_already_set", "A Partner password is already set");
        }
        locks.save(new PartnerLock(user, encoder.encode(pw)));
        return issue(user);
    }

    @Transactional
    public Unlocked unlock(UUID user, Object password) {
        PartnerLock lock = existing(user);
        verifyPartnerPassword(user, lock, password);
        return issue(user, false);
    }

    /** Change needs a valid unlock token as well as the current password; the old tokens stop working. */
    @Transactional
    public Unlocked change(UUID user, String unlockHeader, Object current, Object next) {
        requireUnlocked(user, unlockHeader);
        PartnerLock lock = existing(user);
        verifyPartnerPassword(user, lock, current);
        String pw = checkNew(user, next);
        lock.setPasswordHash(encoder.encode(pw));
        locks.save(lock);
        return issue(user);
    }

    /** Forgot password: proves the account password, deletes the link's messages, sets a new Partner password. */
    @Transactional
    public Unlocked reset(UUID user, Object accountPassword, Object next) {
        if (limiter.blocked(user)) throw tooMany();
        AppUser u = users.findById(user)
                .orElseThrow(() -> new PartnerLockException(HttpStatus.UNAUTHORIZED, "account_gone", "Account no longer exists"));
        if (!(accountPassword instanceof String ap) || ap.isEmpty() || !encoder.matches(ap, u.getPasswordHash())) {
            limiter.recordFailure(user);
            throw new PartnerLockException(HttpStatus.UNAUTHORIZED, "wrong_account_password", "That account password is not correct");
        }
        limiter.clear(user);
        String pw = checkNew(user, next);
        cleanup.removeMessagesFor(user);
        PartnerLock lock = locks.findById(user).orElse(null);
        if (lock == null) {
            locks.save(new PartnerLock(user, encoder.encode(pw)));
        } else {
            lock.setPasswordHash(encoder.encode(pw));
            locks.save(lock);
        }
        return issue(user);
    }

    @Transactional
    public void lockNow(UUID user) {
        unlocks.deleteAllByUser(user);
    }

    /** Removes the password and every token of the user (account deletion). */
    @Transactional
    public void deleteAllFor(UUID user) {
        unlocks.deleteAllByUser(user);
        locks.deleteAllByUser(user);
        limiter.clear(user);
    }

    /** Throws 423 {@code partner_locked} unless the header holds a live token that belongs to this user. */
    @Transactional(readOnly = true)
    public void requireUnlocked(UUID user, String token) {
        if (token == null || token.isBlank() || token.length() > 200) throw locked();
        PartnerUnlock u = unlocks.findByTokenHash(hash(token.trim())).orElse(null);
        if (u == null || !u.getUserId().equals(user) || !u.getExpiresAt().isAfter(Instant.now())) throw locked();
    }

    // ---- internals -----------------------------------------------------------------------------------------

    private PartnerLock existing(UUID user) {
        return locks.findById(user).orElseThrow(() ->
                new PartnerLockException(HttpStatus.CONFLICT, "partner_password_not_set", "Set a Partner password first"));
    }

    private void verifyPartnerPassword(UUID user, PartnerLock lock, Object password) {
        if (limiter.blocked(user)) throw tooMany();
        if (!(password instanceof String pw) || pw.isEmpty() || !encoder.matches(pw.trim(), lock.getPasswordHash())) {
            limiter.recordFailure(user);
            throw new PartnerLockException(HttpStatus.UNAUTHORIZED, "wrong_partner_password", "That Partner password is not correct");
        }
        limiter.clear(user);
    }

    /** Trimmed 4 to 64 characters that differ from the account password. */
    private String checkNew(UUID user, Object password) {
        if (!(password instanceof String raw)) throw bad("invalid_password", "password must be text");
        String pw = raw.trim();
        if (pw.length() < MIN_LEN || pw.length() > MAX_LEN) {
            throw bad("invalid_password", "The Partner password must be " + MIN_LEN + " to " + MAX_LEN + " characters");
        }
        String accountHash = users.findById(user).map(AppUser::getPasswordHash).orElse(null);
        if (accountHash != null && (encoder.matches(pw, accountHash) || encoder.matches(raw, accountHash))) {
            throw bad("same_as_account_password", "The Partner password must be different from your account password");
        }
        return pw;
    }

    private Unlocked issue(UUID user) {
        return issue(user, true);
    }

    /** @param replaceOthers true drops the user's other tokens (password set, change, reset). */
    private Unlocked issue(UUID user, boolean replaceOthers) {
        unlocks.deleteExpired(Instant.now());
        if (replaceOthers) unlocks.deleteAllByUser(user);
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expires = Instant.now().plus(TOKEN_TTL).truncatedTo(ChronoUnit.MILLIS);
        unlocks.save(new PartnerUnlock(user, hash(token), expires));
        return new Unlocked(token, expires);
    }

    static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static PartnerLockException locked() {
        return new PartnerLockException(HttpStatus.LOCKED, "partner_locked", "Enter your Partner password to continue");
    }

    private static PartnerLockException tooMany() {
        return new PartnerLockException(HttpStatus.TOO_MANY_REQUESTS, "too_many_attempts",
                "Too many wrong passwords. Please try again in 15 minutes.");
    }

    private static PartnerLockException bad(String code, String message) {
        return new PartnerLockException(HttpStatus.BAD_REQUEST, code, message);
    }
}
