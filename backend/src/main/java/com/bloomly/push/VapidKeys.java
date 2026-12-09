package com.bloomly.push;

import com.bloomly.domain.AppSecret;
import com.bloomly.domain.AppSecretRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Component;

import java.security.KeyPair;
import java.security.PrivateKey;
import java.util.Objects;

/**
 * The server's VAPID key pair. Taken from configuration when both keys are set, otherwise generated
 * once and kept in the single-row app_secret table so every instance and restart reuses it.
 * The private key is never logged.
 */
@Component
public class VapidKeys {
    static final String ROW = "vapid";
    private static final Logger log = LoggerFactory.getLogger(VapidKeys.class);

    private final AppSecretRepository secrets;
    private final String configuredPublic;
    private final String configuredPrivate;
    private final String subject;
    private volatile Loaded loaded;

    private record Loaded(String publicKey, PrivateKey privateKey) {}

    public VapidKeys(AppSecretRepository secrets,
                     @Value("${bloomly.push.vapid-public-key:}") String configuredPublic,
                     @Value("${bloomly.push.vapid-private-key:}") String configuredPrivate,
                     @Value("${bloomly.push.vapid-subject:mailto:support@bloomly.app}") String subject) {
        this.secrets = secrets;
        this.configuredPublic = configuredPublic == null ? "" : configuredPublic.trim();
        this.configuredPrivate = configuredPrivate == null ? "" : configuredPrivate.trim();
        this.subject = subject == null || subject.isBlank() ? "mailto:support@bloomly.app" : subject.trim();
    }

    public String subject() { return subject; }

    /** Base64url of the 65-byte uncompressed public key (the applicationServerKey). */
    public String publicKey() { return load().publicKey(); }

    public PrivateKey privateKey() { return load().privateKey(); }

    private Loaded load() {
        Loaded l = loaded;
        if (l != null) return l;
        synchronized (this) {
            if (loaded == null) loaded = resolve();
            return loaded;
        }
    }

    private Loaded resolve() {
        if (!configuredPublic.isBlank() && !configuredPrivate.isBlank()) {
            return new Loaded(configuredPublic, EcKeys.privateFromBytes(Base64Url.decode(configuredPrivate)));
        }
        AppSecret row = secrets.findById(ROW).orElse(null);
        if (row == null) {
            KeyPair kp = EcKeys.generate();
            AppSecret fresh = new AppSecret(ROW, Base64Url.encode(EcKeys.publicBytes(kp.getPublic())),
                    Base64Url.encode(EcKeys.privateBytes(kp.getPrivate())));
            try {
                secrets.saveAndFlush(fresh);
                log.info("Generated a new VAPID key pair");
                row = fresh;
            } catch (DataIntegrityViolationException raced) {
                row = Objects.requireNonNull(secrets.findById(ROW).orElse(null), "VAPID row missing");
            }
        }
        return new Loaded(row.getPublicValue(), EcKeys.privateFromBytes(Base64Url.decode(row.getPrivateValue())));
    }
}