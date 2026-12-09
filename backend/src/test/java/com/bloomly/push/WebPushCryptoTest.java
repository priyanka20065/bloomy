package com.bloomly.push;

import com.bloomly.domain.AppSecretRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.PublicKey;
import java.security.Signature;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("h2")
class WebPushCryptoTest {

    @Autowired VapidKeys vapid;
    @Autowired AppSecretRepository secrets;

    @Test
    void rfc8291AppendixAVectorMatches() {
        byte[] plaintext = "When I grow up, I want to be a watermelon".getBytes(StandardCharsets.UTF_8);
        byte[] out = WebPushCrypto.encrypt(plaintext,
                Base64Url.decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
                Base64Url.decode("BTBZMqHH6r4Tts7J_aSIgg"),
                EcKeys.privateFromBytes(Base64Url.decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")),
                Base64Url.decode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
                Base64Url.decode("DGv6ra1nlYgDCS1FRnbzlw"));
        assertEquals("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
                Base64Url.encode(out));
    }

    @Test
    void roundTripWithGeneratedReceiverKeys() {
        KeyPair ua = EcKeys.generate();
        byte[] uaPub = EcKeys.publicBytes(ua.getPublic());
        byte[] auth = new byte[16];
        new java.security.SecureRandom().nextBytes(auth);
        byte[] msg = "{\"type\":\"water\",\"route\":\"/nutrition/hydration\",\"tag\":\"t\"}".getBytes(StandardCharsets.UTF_8);
        byte[] body = WebPushCrypto.encrypt(msg, uaPub, auth);
        assertArrayEquals(msg, WebPushCrypto.decrypt(body, ua.getPrivate(), uaPub, auth));
        // a different auth secret cannot decrypt
        byte[] other = auth.clone();
        other[0] ^= 1;
        assertThrows(IllegalArgumentException.class, () -> WebPushCrypto.decrypt(body, ua.getPrivate(), uaPub, other));
    }

    @Test
    void vapidJwtHasExpectedHeaderClaimsAndVerifiableRawSignature() throws Exception {
        Instant exp = Instant.now().plusSeconds(43200);
        String jwt = Vapid.jwt(Vapid.audience("https://push.example.net:8443/send/abc"), "mailto:support@bloomly.app", exp, vapid.privateKey());
        String[] p = jwt.split("\\.");
        assertEquals(3, p.length);
        assertEquals("{\"typ\":\"JWT\",\"alg\":\"ES256\"}", new String(Base64Url.decode(p[0]), StandardCharsets.UTF_8));
        assertEquals("{\"aud\":\"https://push.example.net:8443\",\"exp\":" + exp.getEpochSecond()
                + ",\"sub\":\"mailto:support@bloomly.app\"}", new String(Base64Url.decode(p[1]), StandardCharsets.UTF_8));
        byte[] raw = Base64Url.decode(p[2]);
        assertEquals(64, raw.length);
        PublicKey pub = EcKeys.publicFromBytes(Base64Url.decode(vapid.publicKey()));
        Signature s = Signature.getInstance("SHA256withECDSA");
        s.initVerify(pub);
        s.update((p[0] + "." + p[1]).getBytes(StandardCharsets.US_ASCII));
        assertTrue(s.verify(rawToDer(raw)));
        assertTrue(Vapid.authorization(jwt, vapid.publicKey()).startsWith("vapid t=" + jwt + ", k="));
    }

    @Test
    void generatedKeysAreStoredOnceAndReused() {
        String pub = vapid.publicKey();
        assertEquals(65, Base64Url.decode(pub).length);
        assertTrue(secrets.findById("vapid").isPresent());
        long rows = secrets.count();
        VapidKeys second = new VapidKeys(secrets, "", "", "");
        assertEquals(pub, second.publicKey());
        assertEquals("mailto:support@bloomly.app", second.subject());
        assertEquals(rows, secrets.count());
    }

    @Test
    void configuredKeysAreUsedInsteadOfTheStoredOnes() {
        KeyPair kp = EcKeys.generate();
        String pub = Base64Url.encode(EcKeys.publicBytes(kp.getPublic()));
        VapidKeys cfg = new VapidKeys(secrets, pub, Base64Url.encode(EcKeys.privateBytes(kp.getPrivate())), "mailto:a@b.co");
        assertEquals(pub, cfg.publicKey());
        assertEquals("mailto:a@b.co", cfg.subject());
        assertNotEquals(pub, vapid.publicKey());
    }

    private static byte[] rawToDer(byte[] raw) {
        byte[] r = derInt(java.util.Arrays.copyOfRange(raw, 0, 32));
        byte[] s = derInt(java.util.Arrays.copyOfRange(raw, 32, 64));
        byte[] out = new byte[6 + r.length + s.length];
        out[0] = 0x30;
        out[1] = (byte) (4 + r.length + s.length);
        out[2] = 2;
        out[3] = (byte) r.length;
        System.arraycopy(r, 0, out, 4, r.length);
        out[4 + r.length] = 2;
        out[5 + r.length] = (byte) s.length;
        System.arraycopy(s, 0, out, 6 + r.length, s.length);
        return out;
    }

    private static byte[] derInt(byte[] v) {
        return new java.math.BigInteger(1, v).toByteArray();
    }
}