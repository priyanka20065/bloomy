package com.bloomly.push;

import com.bloomly.domain.PushSubscription;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;

/** Sends one encrypted Web Push message. The HTTP client is injected so tests can use a local stub server. */
@Component
public class WebPushSender {
    private static final Logger log = LoggerFactory.getLogger(WebPushSender.class);
    /** Returned when no HTTP response was received (network error, bad endpoint). */
    public static final int NO_RESPONSE = -1;

    private final HttpClient http;
    private final VapidKeys keys;

    public WebPushSender(HttpClient http, VapidKeys keys) {
        this.http = http;
        this.keys = keys;
    }

    /** Payload is exactly {"type","route","tag"}; returns the HTTP status or NO_RESPONSE. */
    public int send(PushSubscription sub, String type, String route, String tag) {
        String host = "unknown";
        try {
            URI uri = URI.create(sub.getEndpoint());
            host = uri.getHost() == null ? "unknown" : uri.getHost();
            String json = "{\"type\":" + quote(type) + ",\"route\":" + quote(route) + ",\"tag\":" + quote(tag) + "}";
            byte[] body = WebPushCrypto.encrypt(json.getBytes(StandardCharsets.UTF_8),
                    Base64Url.decode(sub.getP256dh()), Base64Url.decode(sub.getAuth()));
            String jwt = Vapid.jwt(Vapid.audience(sub.getEndpoint()), keys.subject(),
                    Instant.now().plus(Duration.ofHours(12)), keys.privateKey());
            HttpRequest req = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", Vapid.authorization(jwt, keys.publicKey()))
                    .header("Content-Encoding", "aes128gcm")
                    .header("Content-Type", "application/octet-stream")
                    .header("TTL", "3600")
                    .header("Urgency", "normal")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                    .build();
            int status = http.send(req, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status >= 300) log.warn("Push send failed: status={} host={}", status, host);
            return status;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return NO_RESPONSE;
        } catch (IOException | RuntimeException e) {
            log.warn("Push send error: {} host={}", e.getClass().getSimpleName(), host);
            return NO_RESPONSE;
        }
    }

    private static String quote(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
}