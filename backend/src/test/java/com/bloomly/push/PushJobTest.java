package com.bloomly.push;

import com.bloomly.domain.*;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("h2")
class PushJobTest {

    record Hit(String path, String authorization, String encoding, String ttl, String urgency, byte[] body) {}

    @Autowired PushOccurrenceRepository occurrences;
    @Autowired PushSubscriptionRepository subscriptions;
    @Autowired VapidKeys vapid;
    @Autowired HttpClient http;

    HttpServer server;
    final List<Hit> hits = new CopyOnWriteArrayList<>();
    KeyPair receiver = EcKeys.generate();
    byte[] auth = new byte[16];
    int port;

    @BeforeEach
    void start() throws Exception {
        new SecureRandom().nextBytes(auth);
        occurrences.deleteAll();
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0); // ephemeral port
        server.createContext("/", ex -> {
            hits.add(new Hit(ex.getRequestURI().getPath(), ex.getRequestHeaders().getFirst("Authorization"),
                    ex.getRequestHeaders().getFirst("Content-Encoding"), ex.getRequestHeaders().getFirst("TTL"),
                    ex.getRequestHeaders().getFirst("Urgency"), ex.getRequestBody().readAllBytes()));
            int code = ex.getRequestURI().getPath().startsWith("/gone") ? 410 : ex.getRequestURI().getPath().startsWith("/err") ? 500 : 201;
            ex.sendResponseHeaders(code, -1);
            ex.close();
        });
        server.start();
        port = server.getAddress().getPort();
        assertNotEquals(8080, port);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private PushSubscription sub(UUID user, String path) {
        PushSubscription s = new PushSubscription();
        s.setUserId(user);
        s.setEndpoint("http://127.0.0.1:" + port + path);
        s.setP256dh(Base64Url.encode(EcKeys.publicBytes(receiver.getPublic())));
        s.setAuth(Base64Url.encode(auth));
        return subscriptions.save(s);
    }

    private PushOccurrence occ(UUID user, Instant at, String tag) {
        PushOccurrence o = new PushOccurrence();
        o.setUserId(user);
        o.setFireAt(at);
        o.setType("water");
        o.setRoute("/nutrition/hydration");
        o.setTag(tag);
        return occurrences.save(o);
    }

    private PushJob job() {
        return new PushJob(occurrences, subscriptions, new WebPushSender(http, vapid), true);
    }

    @Test
    void sendsDueItemsEncryptedWithVapidThenDeletesThem() throws Exception {
        UUID user = UUID.randomUUID();
        PushSubscription s = sub(user, "/ok/device1");
        Instant now = Instant.now();
        occ(user, now.minusSeconds(30), "due-tag");
        PushOccurrence future = occ(user, now.plus(Duration.ofHours(1)), "later");

        assertEquals(1, job().runOnce(now));

        assertEquals(1, hits.size());
        Hit h = hits.get(0);
        assertEquals("aes128gcm", h.encoding());
        assertEquals("3600", h.ttl());
        assertEquals("normal", h.urgency());
        assertTrue(h.authorization().startsWith("vapid t="));
        assertTrue(h.authorization().endsWith(", k=" + vapid.publicKey()));
        String json = new String(WebPushCrypto.decrypt(h.body(), receiver.getPrivate(),
                EcKeys.publicBytes(receiver.getPublic()), auth), StandardCharsets.UTF_8);
        assertEquals("{\"type\":\"water\",\"route\":\"/nutrition/hydration\",\"tag\":\"due-tag\"}", json);
        assertEquals(1, occurrences.countByUserId(user) );
        assertTrue(occurrences.existsById(future.getId()));
        assertNotNull(subscriptions.findById(s.getId()).orElseThrow().getLastSuccessAt());
    }

    @Test
    void sendsToEveryDeviceOfTheUser() {
        UUID user = UUID.randomUUID();
        sub(user, "/ok/a");
        sub(user, "/ok/b");
        occ(user, Instant.now().minusSeconds(1), "t");
        assertEquals(2, job().runOnce(Instant.now()));
        assertEquals(2, hits.size());
    }

    @Test
    void dropsStaleItemsWithoutSending() {
        UUID user = UUID.randomUUID();
        sub(user, "/ok/x");
        Instant now = Instant.now();
        occ(user, now.minus(Duration.ofMinutes(31)), "stale");
        assertEquals(0, job().runOnce(now));
        assertTrue(hits.isEmpty());
        assertEquals(0, occurrences.countByUserId(user));
    }

    @Test
    void removesSubscriptionOn410ButKeepsItOnOtherErrors() {
        UUID user = UUID.randomUUID();
        PushSubscription gone = sub(user, "/gone/1");
        PushSubscription broken = sub(user, "/err/1");
        occ(user, Instant.now().minusSeconds(1), "t");
        assertEquals(0, job().runOnce(Instant.now()));
        assertFalse(subscriptions.existsById(gone.getId()));
        assertTrue(subscriptions.existsById(broken.getId()));
        assertEquals(0, occurrences.countByUserId(user));
    }

    @Test
    void unreachableEndpointKeepsSubscription() {
        UUID user = UUID.randomUUID();
        PushSubscription s = sub(user, "/ok/y");
        server.stop(0);
        occ(user, Instant.now().minusSeconds(1), "t");
        assertEquals(0, job().runOnce(Instant.now()));
        assertTrue(subscriptions.existsById(s.getId()));
    }
}