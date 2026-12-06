package com.bloomly.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase 10: error bodies never leak stack traces or exception class names, and large JSON
 * responses are gzip-compressed when the client accepts it. Runs against a real server on a
 * random port (never 8080).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("h2")
class ResponseHardeningTest {

    /** A fully qualified Java exception or error class name, e.g. java.lang.IllegalStateException. */
    private static final Pattern CLASS_NAME =
            Pattern.compile("\\b[a-z]+(\\.[a-z]+)+\\.[A-Z]\\w*(Exception|Error)\\b");

    @LocalServerPort int port;
    @Autowired ObjectMapper json;

    private final HttpClient http = HttpClient.newHttpClient();

    @TestConfiguration
    static class BoomConfig {
        @Bean
        BoomController boomController() {
            return new BoomController();
        }
    }

    /** Test-only endpoint that always fails with an unhandled exception. */
    @RestController
    static class BoomController {
        @GetMapping("/api/test-only/boom")
        String boom() {
            throw new IllegalStateException("boom-internal-detail");
        }
    }

    private URI uri(String path) {
        return URI.create("http://localhost:" + port + path);
    }

    private String token() throws Exception {
        String email = "rh" + UUID.randomUUID() + "@example.com";
        String body = json.writeValueAsString(Map.of("name", "T", "email", email, "password", "password123"));
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(uri("/api/auth/register"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body)).build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(201, res.statusCode(), res.body());
        return json.readTree(res.body()).get("token").asText();
    }

    private HttpRequest.Builder authed(String path, String token) {
        return HttpRequest.newBuilder(uri(path)).header("Authorization", "Bearer " + token);
    }

    private static void assertNoLeak(String body) {
        assertFalse(body.contains("trace"), body);
        assertFalse(body.contains("\"exception\""), body);
        assertFalse(CLASS_NAME.matcher(body).find(), body);
        assertFalse(body.contains("java.lang"), body);
        assertFalse(body.contains("org.springframework"), body);
    }

    @Test
    void malformedJsonIs400WithoutInternals() throws Exception {
        String t = token();
        HttpResponse<String> res = http.send(authed("/api/records/water", t)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{")).build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(400, res.statusCode(), res.body());
        assertNoLeak(res.body());
        assertFalse(res.body().contains("JsonParseException"), res.body());
        assertFalse(res.body().contains("HttpMessageNotReadable"), res.body());
    }

    @Test
    void unknownPathIs404WithoutInternals() throws Exception {
        String t = token();
        HttpResponse<String> res = http.send(authed("/api/does-not-exist", t).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(404, res.statusCode(), res.body());
        assertNoLeak(res.body());
        assertFalse(res.body().contains("NoResourceFound"), res.body());
    }

    @Test
    void unhandledErrorIs500WithoutInternals() throws Exception {
        String t = token();
        HttpResponse<String> res = http.send(authed("/api/test-only/boom", t).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(500, res.statusCode(), res.body());
        assertNoLeak(res.body());
        assertFalse(res.body().contains("boom-internal-detail"), res.body());
        assertFalse(res.body().contains("IllegalStateException"), res.body());
    }

    @Test
    void largeJsonIsGzippedWhenAccepted() throws Exception {
        String t = token();
        for (int i = 0; i < 20; i++) {
            Map<String, Object> in = new LinkedHashMap<>();
            in.put("clientId", UUID.randomUUID().toString());
            in.put("date", "2025-03-02");
            in.put("data", Map.of("ml", 250));
            HttpResponse<String> created = http.send(authed("/api/records/water", t)
                            .header("Content-Type", "application/json")
                            .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(in))).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertTrue(created.statusCode() / 100 == 2, created.statusCode() + " " + created.body());
        }

        // Uncompressed size check: the list must exceed the 1KB compression threshold.
        HttpResponse<String> plain = http.send(authed("/api/records/water", t).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, plain.statusCode());
        assertTrue(plain.body().length() > 1024, "list is only " + plain.body().length() + " bytes");
        assertTrue(plain.headers().firstValue("Content-Encoding").isEmpty(),
                "no gzip without Accept-Encoding");

        HttpResponse<byte[]> gz = http.send(authed("/api/records/water", t)
                        .header("Accept-Encoding", "gzip").GET().build(),
                HttpResponse.BodyHandlers.ofByteArray());
        assertEquals(200, gz.statusCode());
        assertEquals("gzip", gz.headers().firstValue("Content-Encoding").orElse(null));
    }
}
