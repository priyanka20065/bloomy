package com.bloomly.files;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;
/**
 * AES-256-GCM with a random 12-byte IV per file. The attachment id is bound in as additional authenticated data,
 * so a ciphertext copied onto another row does not decrypt. Startup fails when the key is not 32 bytes.
 */
@Component
public class FileCrypto {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final SecretKeySpec key;
    public FileCrypto(@Value("${bloomly.files.key}") String base64Key) {
        byte[] k;
        try {
            k = Base64.getDecoder().decode(base64Key == null ? "" : base64Key.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("bloomly.files.key (FILES_KEY) must be base64 text of 32 bytes");
        }
        if (k.length != 32) throw new IllegalStateException("bloomly.files.key (FILES_KEY) must decode to exactly 32 bytes, got " + k.length);
        this.key = new SecretKeySpec(k, "AES");
    }
    public byte[] newIv() {
        byte[] iv = new byte[12];
        RANDOM.nextBytes(iv);
        return iv;
    }
    public byte[] encrypt(UUID id, byte[] iv, byte[] plain) {
        return run(Cipher.ENCRYPT_MODE, id, iv, plain);
    }
    public byte[] decrypt(UUID id, byte[] iv, byte[] cipher) {
        return run(Cipher.DECRYPT_MODE, id, iv, cipher);
    }
    private byte[] run(int mode, UUID id, byte[] iv, byte[] in) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(mode, key, new GCMParameterSpec(128, iv));
            c.updateAAD(id.toString().getBytes(StandardCharsets.US_ASCII));
            return c.doFinal(in);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("File encryption failed (wrong FILES_KEY?)");
        }
    }
}
