package com.bloomly.files;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/** R2BlobStore against a local stub HTTP server on an ephemeral port. */
class R2BlobStoreTest {
    record Seen(String method, String path, String authorization, String contentSha, String amzDate, String host, byte[] body) {}

    static final Pattern AUTH = Pattern.compile(
            "AWS4-HMAC-SHA256 Credential=AKIATESTKEY/20240102/auto/s3/aws4_request,SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=[0-9a-f]{64}");

    HttpServer server;
    final List<Seen> seen = new CopyOnWriteArrayList<>();
    /** Status codes to answer in order; the last one repeats. */
    volatile List<Integer> statuses = List.of(200);
    volatile byte[] responseBody = new byte[0];
    final AtomicInteger calls = new AtomicInteger();
    R2BlobStore store;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", ex -> {
            byte[] body = ex.getRequestBody().readAllBytes();
            seen.add(new Seen(ex.getRequestMethod(), ex.getRequestURI().getRawPath(), ex.getRequestHeaders().getFirst("Authorization"),
                    ex.getRequestHeaders().getFirst("x-amz-content-sha256"), ex.getRequestHeaders().getFirst("x-amz-date"),
                    ex.getRequestHeaders().getFirst("Host"), body));
            int i = Math.min(calls.getAndIncrement(), statuses.size() - 1);
            int status = statuses.get(i);
            byte[] out = status == 200 && ex.getRequestMethod().equals("GET") ? responseBody : new byte[0];
            ex.sendResponseHeaders(status, out.length == 0 ? -1 : out.length);
            if (out.length > 0) ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
        int port = server.getAddress().getPort();
        assertNotEquals(8080, port);
        Clock clock = Clock.fixed(Instant.parse("2024-01-02T03:04:05Z"), ZoneOffset.UTC);
        store = new R2BlobStore(new R2Settings("http://127.0.0.1:" + port + "/", "my-bucket", "AKIATESTKEY", "SECRET-VALUE", ""),
                HttpClient.newHttpClient(), clock);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void putSendsSignedPathStyleRequestWithPayloadHash() throws Exception {
        byte[] bytes = {1, 2, 3, 4, 5};
        store.put("files/u 1/a+b", bytes);

        assertEquals(1, seen.size());
        Seen s = seen.get(0);
        assertEquals("PUT", s.method());
        assertEquals("/my-bucket/files/u%201/a%2Bb", s.path());
        assertArrayEquals(bytes, s.body());
        assertEquals(SigV4.sha256Hex(bytes), s.contentSha());
        assertEquals("20240102T030405Z", s.amzDate());
        assertTrue(s.host().startsWith("127.0.0.1:"), s.host());
        Matcher m = AUTH.matcher(s.authorization());
        assertTrue(m.matches(), "Authorization header format: " + s.authorization());
        assertFalse(s.authorization().contains("SECRET-VALUE"));
    }

    @Test
    void getReturnsBodyAndSignsEmptyPayload() throws Exception {
        responseBody = new byte[]{9, 8, 7};
        Optional<byte[]> got = store.get("files/x/y");
        assertArrayEquals(new byte[]{9, 8, 7}, got.orElseThrow());
        assertEquals(SigV4.sha256Hex(new byte[0]), seen.get(0).contentSha());
        assertEquals("GET", seen.get(0).method());
    }

    @Test
    void getTreats404AsNotFoundAndDeleteTreats404AsSuccess() throws Exception {
        statuses = List.of(404);
        assertTrue(store.get("k").isEmpty());
        store.delete("k");
        assertEquals("DELETE", seen.get(1).method());
    }

    @Test
    void retriesOnceOnServerError() throws Exception {
        statuses = List.of(500, 200);
        store.put("k", new byte[]{1});
        assertEquals(2, seen.size());
        assertArrayEquals(seen.get(0).body(), seen.get(1).body());
    }

    @Test
    void givesUpAfterTwoServerErrorsWithoutLeakingKeyOrSecrets() {
        statuses = List.of(503);
        BlobStoreException e = assertThrows(BlobStoreException.class, () -> store.put("files/secret-user/secret-id", new byte[]{1}));
        assertEquals(2, seen.size());
        assertTrue(e.getMessage().contains("503"));
        for (String forbidden : List.of("secret-user", "secret-id", "SECRET-VALUE", "AKIATESTKEY", "Signature")) {
            assertFalse(e.getMessage().contains(forbidden), forbidden);
        }
    }

    @Test
    void clientErrorIsNotRetried() {
        statuses = List.of(403);
        assertThrows(BlobStoreException.class, () -> store.get("k"));
        assertEquals(1, seen.size());
    }

    @Test
    void ioErrorIsRetriedThenReported() {
        int port = server.getAddress().getPort();
        server.stop(0); // connection refused on both tries
        R2BlobStore dead = new R2BlobStore(new R2Settings("http://127.0.0.1:" + port, "b", "AKIATESTKEY", "s", "auto"),
                HttpClient.newHttpClient(), Clock.systemUTC());
        BlobStoreException e = assertThrows(BlobStoreException.class, () -> dead.get("k"));
        assertTrue(e.getMessage().contains("I/O error"));
    }

    @Test
    void settingsEnabledOnlyWhenAllFourAreSetAndRegionDefaultsToAuto() {
        assertTrue(new R2Settings("https://x", "b", "k", "s", null).enabled());
        assertEquals("auto", new R2Settings("https://x", "b", "k", "s", " ").region());
        assertFalse(new R2Settings("", "b", "k", "s", "auto").enabled());
        assertFalse(new R2Settings("https://x", " ", "k", "s", "auto").enabled());
        assertFalse(new R2Settings("https://x", "b", "", "s", "auto").enabled());
        assertFalse(new R2Settings("https://x", "b", "k", null, "auto").enabled());
        assertFalse(new R2Settings("https://x", "b", "k", "topsecret", "auto").toString().contains("topsecret"));
        assertInstanceOf(DatabaseBlobStore.class, new StorageConfig().fileBlobStore("", "b", "k", "s", "auto"));
        assertInstanceOf(R2BlobStore.class, new StorageConfig().fileBlobStore("https://x.example", "b", "k", "s", "auto"));
        assertThrows(IllegalStateException.class, () -> new StorageConfig().fileBlobStore("not a url", "b", "k", "s", "auto"));
    }
}
