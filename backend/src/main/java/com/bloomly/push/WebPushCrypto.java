package com.bloomly.push;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.util.Arrays;

/** RFC 8291 Web Push message encryption (aes128gcm content coding, single record) using only the JDK. */
public final class WebPushCrypto {
    static final int RECORD_SIZE = 4096;
    private static final SecureRandom RANDOM = new SecureRandom();

    private WebPushCrypto() {}

    /** Encrypts with a fresh ephemeral key pair and random salt. */
    public static byte[] encrypt(byte[] plaintext, byte[] uaPublic, byte[] authSecret) {
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        KeyPair eph = EcKeys.generate();
        return encrypt(plaintext, uaPublic, authSecret, eph.getPrivate(), EcKeys.publicBytes(eph.getPublic()), salt);
    }

    /** Deterministic form (used by tests with the RFC 8291 Appendix A vector). */
    public static byte[] encrypt(byte[] plaintext, byte[] uaPublic, byte[] authSecret,
                                 PrivateKey asPrivate, byte[] asPublic, byte[] salt) {
        if (plaintext.length > RECORD_SIZE - 17 - 2 - 86) // keep one record within 4096 bytes incl. header
            throw new IllegalArgumentException("Payload too large");
        try {
            KeyAgreement ka = KeyAgreement.getInstance("ECDH");
            ka.init(asPrivate);
            ka.doPhase(EcKeys.publicFromBytes(uaPublic), true);
            byte[] ecdh = ka.generateSecret();

            byte[] prkKey = hmac(authSecret, ecdh);
            byte[] keyInfo = concat("WebPush: info\0".getBytes(StandardCharsets.US_ASCII), uaPublic, asPublic);
            byte[] ikm = hmac(prkKey, concat(keyInfo, new byte[]{1}));

            byte[] prk = hmac(salt, ikm);
            byte[] cek = Arrays.copyOf(hmac(prk, concat("Content-Encoding: aes128gcm\0".getBytes(StandardCharsets.US_ASCII), new byte[]{1})), 16);
            byte[] nonce = Arrays.copyOf(hmac(prk, concat("Content-Encoding: nonce\0".getBytes(StandardCharsets.US_ASCII), new byte[]{1})), 12);

            byte[] padded = concat(plaintext, new byte[]{2}); // 0x02 = last record delimiter, no extra padding
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(cek, "AES"), new GCMParameterSpec(128, nonce));
            byte[] ct = c.doFinal(padded);

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            out.write(salt);
            out.write(new byte[]{0, 0, (byte) (RECORD_SIZE >> 8), (byte) RECORD_SIZE});
            out.write(asPublic.length);
            out.write(asPublic);
            out.write(ct);
            return out.toByteArray();
        } catch (GeneralSecurityException | java.io.IOException e) {
            throw new IllegalStateException("Push encryption failed", e);
        }
    }

    /** Reverse of encrypt, for tests and verification. Returns the plaintext without the delimiter. */
    public static byte[] decrypt(byte[] body, PrivateKey uaPrivate, byte[] uaPublic, byte[] authSecret) {
        try {
            byte[] salt = Arrays.copyOfRange(body, 0, 16);
            int idLen = body[20] & 0xff;
            byte[] asPublic = Arrays.copyOfRange(body, 21, 21 + idLen);
            byte[] ct = Arrays.copyOfRange(body, 21 + idLen, body.length);

            KeyAgreement ka = KeyAgreement.getInstance("ECDH");
            ka.init(uaPrivate);
            ka.doPhase(EcKeys.publicFromBytes(asPublic), true);
            byte[] ecdh = ka.generateSecret();
            byte[] prkKey = hmac(authSecret, ecdh);
            byte[] keyInfo = concat("WebPush: info\0".getBytes(StandardCharsets.US_ASCII), uaPublic, asPublic);
            byte[] ikm = hmac(prkKey, concat(keyInfo, new byte[]{1}));
            byte[] prk = hmac(salt, ikm);
            byte[] cek = Arrays.copyOf(hmac(prk, concat("Content-Encoding: aes128gcm\0".getBytes(StandardCharsets.US_ASCII), new byte[]{1})), 16);
            byte[] nonce = Arrays.copyOf(hmac(prk, concat("Content-Encoding: nonce\0".getBytes(StandardCharsets.US_ASCII), new byte[]{1})), 12);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(cek, "AES"), new GCMParameterSpec(128, nonce));
            byte[] padded = c.doFinal(ct);
            int end = padded.length;
            while (end > 0 && padded[end - 1] == 0) end--;
            if (end == 0 || (padded[end - 1] != 2 && padded[end - 1] != 1)) throw new IllegalArgumentException("Bad padding");
            return Arrays.copyOf(padded, end - 1);
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("Cannot decrypt", e);
        }
    }

    static byte[] hmac(byte[] key, byte[] data) {
        try {
            Mac m = Mac.getInstance("HmacSHA256");
            m.init(new SecretKeySpec(key.length == 0 ? new byte[32] : key, "HmacSHA256"));
            return m.doFinal(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (byte[] p : parts) o.writeBytes(p);
        return o.toByteArray();
    }
}