package com.bloomly.web;

import com.bloomly.domain.PushOccurrenceRepository;
import com.bloomly.domain.PushSubscriptionRepository;
import com.bloomly.push.Base64Url;
import com.bloomly.push.EcKeys;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class PushApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired PushSubscriptionRepository subs;
    @Autowired PushOccurrenceRepository occurrences;

    private String[] register() throws Exception {
        String email = "push" + UUID.randomUUID() + "@example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "Pu", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new String[]{n.get("token").asText(), n.get("user").get("id").asText()};
    }

    private static String endpoint() {
        return "https://push.example.invalid/send/" + UUID.randomUUID();
    }

    private Map<String, Object> subBody(String endpoint) {
        String p = Base64Url.encode(EcKeys.publicBytes(EcKeys.generate().getPublic()));
        return Map.of("endpoint", endpoint, "keys", Map.of("p256dh", p, "auth", Base64Url.encode(new byte[16])));
    }

    private MvcResult call(String method, String url, String token, Object body) throws Exception {
        var b = switch (method) {
            case "POST" -> post(url);
            case "PUT" -> put(url);
            case "DELETE" -> delete(url);
            default -> get(url);
        };
        if (token != null) b.header("Authorization", "Bearer " + token);
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b).andReturn();
    }

    private static Map<String, Object> item(Instant at, String type, String route, String tag) {
        Map<String, Object> m = new HashMap<>();
        m.put("fireAt", at.toString());
        m.put("type", type);
        m.put("route", route);
        m.put("tag", tag);
        return m;
    }

    @Test
    void keyEndpointReturnsPublicKeyAndNeedsAuth() throws Exception {
        String token = register()[0];
        MvcResult r = call("GET", "/api/push/key", token, null);
        assertEquals(200, r.getResponse().getStatus());
        String key = json.readTree(r.getResponse().getContentAsString()).get("publicKey").asText();
        assertEquals(65, Base64Url.decode(key).length);
        assertEquals(401, call("GET", "/api/push/key", null, null).getResponse().getStatus());
        assertEquals(401, call("PUT", "/api/push/schedule", null, Map.of("items", List.of())).getResponse().getStatus());
    }

    @Test
    void subscriptionUpsertsByEndpointAndDeleteIsUserScoped() throws Exception {
        String[] a = register();
        String[] b = register();
        String ep = endpoint();
        assertEquals(200, call("POST", "/api/push/subscription", a[0], subBody(ep)).getResponse().getStatus());
        assertEquals(200, call("POST", "/api/push/subscription", a[0], subBody(ep)).getResponse().getStatus());
        assertEquals(1, subs.findByUserId(UUID.fromString(a[1])).size());

        // another user cannot delete it
        assertEquals(204, call("DELETE", "/api/push/subscription", b[0], Map.of("endpoint", ep)).getResponse().getStatus());
        assertEquals(1, subs.findByUserId(UUID.fromString(a[1])).size());
        assertEquals(204, call("DELETE", "/api/push/subscription", a[0], Map.of("endpoint", ep)).getResponse().getStatus());
        assertEquals(0, subs.findByUserId(UUID.fromString(a[1])).size());
    }

    @Test
    void subscriptionValidation() throws Exception {
        String t = register()[0];
        assertEquals(400, call("POST", "/api/push/subscription", t, subBody("http://insecure.example/x")).getResponse().getStatus());
        assertEquals(400, call("POST", "/api/push/subscription", t, subBody("https://e.example/" + "x".repeat(1000))).getResponse().getStatus());
        assertEquals(400, call("POST", "/api/push/subscription", t,
                Map.of("endpoint", endpoint(), "keys", Map.of("p256dh", "AAAA", "auth", Base64Url.encode(new byte[16])))).getResponse().getStatus());
        assertEquals(400, call("POST", "/api/push/subscription", t, Map.of("endpoint", endpoint())).getResponse().getStatus());
        // endpoint of exactly 1000 characters is accepted
        String ep = "https://e.example/" + "x".repeat(1000 - "https://e.example/".length());
        assertEquals(200, call("POST", "/api/push/subscription", t, subBody(ep)).getResponse().getStatus());
    }

    @Test
    void scheduleReplacesAtomicallyAndIsUserScoped() throws Exception {
        String[] a = register();
        String[] b = register();
        UUID ua = UUID.fromString(a[1]);
        Instant now = Instant.now();
        var first = Map.of("items", List.of(item(now.plus(Duration.ofHours(1)), "water", "/nutrition/hydration", "k1"),
                item(now.plus(Duration.ofHours(2)), "habits", "/life/habit-garden", "k2")));
        assertEquals(200, call("PUT", "/api/push/schedule", a[0], first).getResponse().getStatus());
        assertEquals(200, call("PUT", "/api/push/schedule", b[0],
                Map.of("items", List.of(item(now.plus(Duration.ofHours(3)), "bedtime", "/health/sleep", "b1")))).getResponse().getStatus());
        assertEquals(2, occurrences.countByUserId(ua));

        // replace
        var second = Map.of("items", List.of(item(now.minus(Duration.ofMinutes(4)), "medicines", "/health/medicines", "k3")));
        MvcResult r = call("PUT", "/api/push/schedule", a[0], second);
        assertEquals(1, json.readTree(r.getResponse().getContentAsString()).get("count").asInt());
        var rows = occurrences.findByUserIdOrderByFireAtAsc(ua);
        assertEquals(1, rows.size());
        assertEquals("k3", rows.get(0).getTag());
        assertEquals(1, occurrences.countByUserId(UUID.fromString(b[1])));

        // empty list clears
        assertEquals(200, call("PUT", "/api/push/schedule", a[0], Map.of("items", List.of())).getResponse().getStatus());
        assertEquals(0, occurrences.countByUserId(ua));
    }

    @Test
    void invalidScheduleLeavesExistingScheduleUntouched() throws Exception {
        String[] a = register();
        UUID ua = UUID.fromString(a[1]);
        Instant now = Instant.now();
        assertEquals(200, call("PUT", "/api/push/schedule", a[0],
                Map.of("items", List.of(item(now.plusSeconds(3600), "water", "/nutrition/hydration", "keep")))).getResponse().getStatus());

        List<Map<String, Object>> bad = List.of(
                item(now.plusSeconds(60), "unknown", "/nutrition/hydration", "t"),
                item(now.plusSeconds(60), "water", "/somewhere/else", "t"),
                item(now.plusSeconds(60), "water", "/nutrition/hydration", ""),
                item(now.plusSeconds(60), "water", "/nutrition/hydration", "x".repeat(121)),
                item(now.minus(Duration.ofMinutes(6)), "water", "/nutrition/hydration", "t"),
                item(now.plus(Duration.ofDays(8)).plusSeconds(60), "water", "/nutrition/hydration", "t"));
        for (var it : bad) {
            assertEquals(400, call("PUT", "/api/push/schedule", a[0], Map.of("items", List.of(it))).getResponse().getStatus(), it.toString());
        }
        Map<String, Object> notDate = item(now, "water", "/nutrition/hydration", "t");
        notDate.put("fireAt", "tomorrow");
        assertEquals(400, call("PUT", "/api/push/schedule", a[0], Map.of("items", List.of(notDate))).getResponse().getStatus());
        assertEquals(1, occurrences.countByUserId(ua));
    }

    @Test
    void scheduleLimitIs500Items() throws Exception {
        String t = register()[0];
        Instant at = Instant.now().plusSeconds(3600);
        List<Object> items = new ArrayList<>();
        for (int i = 0; i < 500; i++) items.add(item(at, "water", "/nutrition/hydration", "k" + i));
        assertEquals(200, call("PUT", "/api/push/schedule", t, Map.of("items", items)).getResponse().getStatus());
        items.add(item(at, "water", "/nutrition/hydration", "k500"));
        assertEquals(400, call("PUT", "/api/push/schedule", t, Map.of("items", items)).getResponse().getStatus());
    }

    @Test
    void everyAllowedTypeAndRouteIsAccepted() throws Exception {
        String t = register()[0];
        Instant at = Instant.now().plusSeconds(600);
        List<Object> items = List.of(
                item(at, "appointments", "/life/appointments", "a"), item(at, "medicines", "/health/medicines", "m"),
                item(at, "planner", "/life/weekly-planner", "p"), item(at, "water", "/nutrition/hydration", "w"),
                item(at, "bedtime", "/health/sleep", "b"), item(at, "habits", "/life/habit-garden", "h"));
        assertEquals(200, call("PUT", "/api/push/schedule", t, Map.of("items", items)).getResponse().getStatus());
    }

    @Test
    void deletingTheAccountRemovesPushRowsOfThatUserOnly() throws Exception {
        String[] a = register();
        String[] b = register();
        UUID ua = UUID.fromString(a[1]);
        UUID ub = UUID.fromString(b[1]);
        for (String[] u : List.of(a, b)) {
            call("POST", "/api/push/subscription", u[0], subBody(endpoint()));
            call("PUT", "/api/push/schedule", u[0], Map.of("items", List.of(
                    item(Instant.now().plusSeconds(3600), "water", "/nutrition/hydration", "k"))));
        }
        assertEquals(1, subs.countByUserId(ua));
        assertEquals(1, occurrences.countByUserId(ua));

        mvc.perform(delete("/api/me").header("Authorization", "Bearer " + a[0])).andExpect(status().isNoContent());

        assertEquals(0, subs.countByUserId(ua));
        assertEquals(0, occurrences.countByUserId(ua));
        assertEquals(1, subs.countByUserId(ub));
        assertEquals(1, occurrences.countByUserId(ub));
    }
}