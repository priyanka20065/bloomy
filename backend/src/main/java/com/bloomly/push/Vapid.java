package com.bloomly.push;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.PrivateKey;
import java.security.Signature;
import java.time.Instant;

/** RFC 8292 VAPID: ES256 JWT and the Authorization header value. */
public final class Vapid {
    private Vapid() {}

    /** Scheme and authority of the endpoint, e.g. https://fcm.googleapis.com. */
    public static String audience(String endpoint) {
        URI u = URI.create(endpoint);
        int port = u.getPort();
        return u.getScheme() + "://" + u.getHost() + (port == -1 ? "" : ":" + port);
    }

    public static String jwt(String audience, String subject, Instant expiresAt, PrivateKey key) {
        String header = Base64Url.encode("{\"typ\":\"JWT\",\"alg\":\"ES256\"}".getBytes(StandardCharsets.UTF_8));
        String claims = Base64Url.encode(("{\"aud\":\"" + esc(audience) + "\",\"exp\":" + expiresAt.getEpochSecond()
                + ",\"sub\":\"" + esc(subject) + "\"}").getBytes(StandardCharsets.UTF_8));
        String input = header + "." + claims;
        try {
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initSign(key);
            s.update(input.getBytes(StandardCharsets.US_ASCII));
            return input + "." + Base64Url.encode(derToRaw(s.sign(), 32));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("VAPID signing failed", e);
        }
    }

    public static String authorization(String jwt, String publicKey) {
        return "vapid t=" + jwt + ", k=" + publicKey;
    }

    private static String esc(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    /** Converts an ASN.1 DER ECDSA signature to the fixed-width R||S form JWS requires. */
    static byte[] derToRaw(byte[] der, int size) {
        int i = 2;
        if ((der[1] & 0x80) != 0) i = 2 + (der[1] & 0x7f);
        if (der[i] != 2) throw new IllegalArgumentException("Bad DER signature");
        int rl = der[i + 1] & 0xff;
        byte[] r = java.util.Arrays.copyOfRange(der, i + 2, i + 2 + rl);
        i = i + 2 + rl;
        if (der[i] != 2) throw new IllegalArgumentException("Bad DER signature");
        int sl = der[i + 1] & 0xff;
        byte[] s = java.util.Arrays.copyOfRange(der, i + 2, i + 2 + sl);
        byte[] out = new byte[size * 2];
        copyRight(r, out, 0, size);
        copyRight(s, out, size, size);
        return out;
    }

    private static void copyRight(byte[] v, byte[] out, int off, int size) {
        int start = 0;
        while (start < v.length - 1 && v[start] == 0) start++;
        int len = v.length - start;
        if (len > size) throw new IllegalArgumentException("Integer too large");
        System.arraycopy(v, start, out, off + size - len, len);
    }
}