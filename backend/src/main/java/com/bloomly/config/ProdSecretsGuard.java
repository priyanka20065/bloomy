package com.bloomly.config;

import java.nio.charset.StandardCharsets;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Fails startup under the {@code prod} profile when a development secret or a too-short JWT
 * secret is configured. Failure messages name the offending environment variable and never
 * include any secret value.
 */
@Component
@Profile("prod")
public class ProdSecretsGuard implements InitializingBean {

    /** Development default for {@code bloomly.jwt.secret}. Must match application.yml. */
    static final String DEV_JWT_SECRET = "bloomly-dev-secret-change-me-bloomly-dev-secret-change-me";

    /** Development default for {@code bloomly.files.key}. Must match application.yml. */
    static final String DEV_FILES_KEY = "Ymxvb21seS1kZXYtb25seS1maWxlcy1rZXktMzJiISE=";

    /** Minimum JWT secret length in UTF-8 bytes (HMAC-SHA256 key size). */
    static final int MIN_JWT_SECRET_BYTES = 32;

    private final String jwtSecret;
    private final String filesKey;

    public ProdSecretsGuard(
            @Value("${bloomly.jwt.secret}") String jwtSecret,
            @Value("${bloomly.files.key}") String filesKey) {
        this.jwtSecret = jwtSecret;
        this.filesKey = filesKey;
    }

    @Override
    public void afterPropertiesSet() {
        if (jwtSecret == null || DEV_JWT_SECRET.equals(jwtSecret)) {
            throw new IllegalStateException(
                    "JWT_SECRET must be set to a non-development value in the prod profile");
        }
        if (jwtSecret.getBytes(StandardCharsets.UTF_8).length < MIN_JWT_SECRET_BYTES) {
            throw new IllegalStateException(
                    "JWT_SECRET must be at least " + MIN_JWT_SECRET_BYTES + " bytes in UTF-8 in the prod profile");
        }
        if (filesKey == null || DEV_FILES_KEY.equals(filesKey)) {
            throw new IllegalStateException(
                    "FILES_KEY must be set to a non-development value in the prod profile");
        }
    }
}
