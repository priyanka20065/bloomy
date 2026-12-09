package com.bloomly.push;

import java.util.Base64;

/** Unpadded base64url helpers. */
public final class Base64Url {
    private Base64Url() {}

    public static String encode(byte[] b) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    /** Decodes unpadded or padded base64url; throws IllegalArgumentException on bad input. */
    public static byte[] decode(String s) {
        return Base64.getUrlDecoder().decode(s);
    }
}