package com.bloomly.web;

import com.bloomly.domain.PushSubscription;
import com.bloomly.push.Base64Url;
import com.bloomly.push.EcKeys;
import com.bloomly.push.WebPushSender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** A saved partner message pushes a text-free notification to the other person's devices. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class PartnerPushTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @MockitoBean WebPushSender sender;

    private String[] register(String name) throws Exception {
        String email = "pp" + UUID.randomUUID() + "@example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", name, "email", email, "password", "password123")))).andReturn();
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new String[]{n.get("token").asText(), n.get("user").get("id").asText()};
    }

    private MvcResult send(String method, String url, String token, Object body) throws Exception {
        var b = "PUT".equals(method) ? put(url) : post(url);
        b.header("Authorization", "Bearer " + token);
        if (PartnerUnlockTestSupport.needsUnlock(url)) {
            b.header(PartnerLockService.HEADER, PartnerUnlockTestSupport.token(mvc, json, token));
        }
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b).andReturn();
    }

    @Test
    void messagePushesTypePartnerWithoutTextToThePartnersDevices() throws Exception {
        String[] a = register("Alice");
        String[] b = register("Bob");
        String code = json.readTree(send("POST", "/api/partner/invite", a[0], null).getResponse().getContentAsString()).get("code").asText();
        assertEquals(200, send("POST", "/api/partner/accept", b[0], Map.of("code", code)).getResponse().getStatus());

        String endpoint = "https://push.example.invalid/send/" + UUID.randomUUID();
        String p = Base64Url.encode(EcKeys.publicBytes(EcKeys.generate().getPublic()));
        assertEquals(200, send("POST", "/api/push/subscription", a[0],
                Map.of("endpoint", endpoint, "keys", Map.of("p256dh", p, "auth", Base64Url.encode(new byte[16])))).getResponse().getStatus());

        String text = "PRIVATE-MESSAGE-TEXT";
        assertEquals(201, send("POST", "/api/partner/messages", b[0], Map.of("text", text)).getResponse().getStatus());

        ArgumentCaptor<PushSubscription> sub = ArgumentCaptor.forClass(PushSubscription.class);
        ArgumentCaptor<String> type = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> route = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> tag = ArgumentCaptor.forClass(String.class);
        verify(sender, timeout(5000).times(1)).send(sub.capture(), type.capture(), route.capture(), tag.capture());
        assertEquals(endpoint, sub.getValue().getEndpoint());
        assertEquals(a[1], sub.getValue().getUserId().toString());
        assertEquals("partner", type.getValue());
        assertEquals("/life/partner", route.getValue());
        assertEquals("bloomly-partner-message", tag.getValue());
        assertFalse((type.getValue() + route.getValue() + tag.getValue()).contains(text));

        // the sender's own devices are not pushed
        String ownEndpoint = "https://push.example.invalid/send/" + UUID.randomUUID();
        assertEquals(200, send("POST", "/api/push/subscription", b[0],
                Map.of("endpoint", ownEndpoint, "keys", Map.of("p256dh", p, "auth", Base64Url.encode(new byte[16])))).getResponse().getStatus());
        assertEquals(201, send("POST", "/api/partner/messages", b[0], Map.of("text", "again")).getResponse().getStatus());
        verify(sender, timeout(5000).times(2)).send(any(PushSubscription.class), eq("partner"), eq("/life/partner"), eq("bloomly-partner-message"));
        verify(sender, never()).send(argThat(s -> s.getEndpoint().equals(ownEndpoint)), anyString(), anyString(), anyString());
    }

    @Test
    void scheduleAllowListAcceptsPartnerTypeAndRoute() throws Exception {
        String[] a = register("Alice");
        Map<String, Object> item = Map.of("fireAt", Instant.now().plusSeconds(3600).toString(), "type", "partner",
                "route", "/life/partner", "tag", "bloomly-partner-message");
        assertEquals(200, send("PUT", "/api/push/schedule", a[0], Map.of("items", List.of(item))).getResponse().getStatus());
    }
}
