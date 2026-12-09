package com.bloomly.push;

import java.math.BigInteger;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;

/** P-256 key helpers: raw 65-byte uncompressed public points and 32-byte private scalars. */
public final class EcKeys {
    private EcKeys() {}

    private static ECParameterSpec params() {
        try {
            AlgorithmParameters ap = AlgorithmParameters.getInstance("EC");
            ap.init(new ECGenParameterSpec("secp256r1"));
            return ap.getParameterSpec(ECParameterSpec.class);
        } catch (Exception e) {
            throw new IllegalStateException("P-256 not available", e);
        }
    }

    public static KeyPair generate() {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"));
            return g.generateKeyPair();
        } catch (Exception e) {
            throw new IllegalStateException("Cannot generate P-256 key", e);
        }
    }

    /** 65 bytes: 0x04 || X || Y. */
    public static byte[] publicBytes(PublicKey key) {
        ECPoint w = ((ECPublicKey) key).getW();
        byte[] out = new byte[65];
        out[0] = 4;
        System.arraycopy(fixed(w.getAffineX(), 32), 0, out, 1, 32);
        System.arraycopy(fixed(w.getAffineY(), 32), 0, out, 33, 32);
        return out;
    }

    public static byte[] privateBytes(PrivateKey key) {
        return fixed(((ECPrivateKey) key).getS(), 32);
    }

    public static PublicKey publicFromBytes(byte[] raw) {
        if (raw == null || raw.length != 65 || raw[0] != 4) throw new IllegalArgumentException("Not an uncompressed P-256 point");
        try {
            BigInteger x = new BigInteger(1, Arrays.copyOfRange(raw, 1, 33));
            BigInteger y = new BigInteger(1, Arrays.copyOfRange(raw, 33, 65));
            return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(new ECPoint(x, y), params()));
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalArgumentException("Not a valid P-256 point", e);
        }
    }

    public static PrivateKey privateFromBytes(byte[] raw) {
        if (raw == null || raw.length != 32) throw new IllegalArgumentException("Not a P-256 scalar");
        try {
            return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(new BigInteger(1, raw), params()));
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalArgumentException("Not a valid P-256 scalar", e);
        }
    }

    private static byte[] fixed(BigInteger v, int len) {
        byte[] b = v.toByteArray();
        if (b.length == len) return b;
        byte[] out = new byte[len];
        if (b.length > len) System.arraycopy(b, b.length - len, out, 0, len);
        else System.arraycopy(b, 0, out, len - b.length, b.length);
        return out;
    }
}