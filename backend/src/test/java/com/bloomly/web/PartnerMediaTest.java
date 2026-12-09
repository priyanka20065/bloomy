package com.bloomly.web;

import com.bloomly.domain.AttachmentRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** Photos and voice clips in partner messages, plus the per-person theme. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class PartnerMediaTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AttachmentRepository attachments;

    private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 1, 2, 3, 4};
    private static final byte[] WEBM = {0x1A, 0x45, (byte) 0xDF, (byte) 0xA3, 9, 8, 7};

    private record U(String token, UUID id) {}

    private U register(String name) throws Exception {
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", name, "email", "pm" + UUID.randomUUID() + "@example.com",
                        "password", "password123")))).andReturn();
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new U(n.get("token").asText(), UUID.fromString(n.get("user").get("id").asText()));
    }

    private U[] pair() throws Exception {
        U a = register("Alice"), b = register("Bob");
        String code = json.readTree(call("POST", "/api/partner/invite", a, null).getResponse().getContentAsString()).get("code").asText();
        assertEquals(200, call("POST", "/api/partner/accept", b, Map.of("code", code)).getResponse().getStatus());
        return new U[]{a, b};
    }

    private MvcResult call(String method, String url, U u, Object body) throws Exception {
        MockHttpServletRequestBuilder b = switch (method) {
            case "PUT" -> put(url);
            case "DELETE" -> delete(url);
            case "GET" -> get(url);
            default -> post(url);
        };
        b.header("Authorization", "Bearer " + u.token());
        if (PartnerUnlockTestSupport.needsUnlock(url)) {
            b.header(PartnerLockService.HEADER, PartnerUnlockTestSupport.token(mvc, json, u.token()));
        }
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b).andReturn();
    }

    private int status(String method, String url, U u, Object body) throws Exception {
        return call(method, url, u, body).getResponse().getStatus();
    }

    private String upload(U u, byte[] bytes, String type, String purpose) throws Exception {
        MvcResult r = mvc.perform(multipart("/api/files").file(new MockMultipartFile("file", "f", type, bytes))
                .param("purpose", purpose).header("Authorization", "Bearer " + u.token())).andReturn();
        assertEquals(201, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        return json.readTree(r.getResponse().getContentAsString()).get("id").asText();
    }

    private Map<String, Object> msg(Object text, Object att, Object dur) {
        Map<String, Object> m = new HashMap<>();
        if (text != null) m.put("text", text);
        if (att != null) m.put("attachmentId", att);
        if (dur != null) m.put("durationSec", dur);
        return m;
    }

    @Test
    void photoAndAudioMessagesWithAndWithoutText() throws Exception {
        U[] p = pair();
        String img = upload(p[0], JPEG, "image/jpeg", "partner");
        MvcResult r = call("POST", "/api/partner/messages", p[0], msg(null, img, null));
        assertEquals(201, r.getResponse().getStatus());
        JsonNode v = json.readTree(r.getResponse().getContentAsString());
        assertEquals("photo", v.get("kind").asText());
        assertEquals(img, v.get("attachmentId").asText());
        assertEquals("image/jpeg", v.get("contentType").asText());
        assertEquals("", v.get("text").asText());
        assertTrue(v.get("durationSec").isNull());

        String clip = upload(p[0], WEBM, "audio/webm;codecs=opus", "partner");
        r = call("POST", "/api/partner/messages", p[0], msg("listen", clip, 42));
        assertEquals(201, r.getResponse().getStatus());
        v = json.readTree(r.getResponse().getContentAsString());
        assertEquals("audio", v.get("kind").asText());
        assertEquals(42, v.get("durationSec").asInt());
        assertEquals("listen", v.get("text").asText());

        assertEquals(201, status("POST", "/api/partner/messages", p[1], Map.of("text", "hi")));
        JsonNode list = json.readTree(call("GET", "/api/partner/messages", p[1], null).getResponse().getContentAsString());
        assertEquals(3, list.size());
        assertEquals("photo", list.get(0).get("kind").asText());
        assertEquals("text", list.get(2).get("kind").asText());
        assertTrue(list.get(2).get("attachmentId").isNull());
    }

    @Test
    void rejectsBadAttachmentsTextAndDurations() throws Exception {
        U[] p = pair();
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg(null, null, null)));
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg("  ", null, null)));
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg("x", null, 5)));

        String theirs = upload(p[1], JPEG, "image/jpeg", "partner");
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg(null, theirs, null)));
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg(null, "nope", null)));
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg(null, UUID.randomUUID().toString(), null)));

        String vault = upload(p[0], JPEG, "image/jpeg", "note");
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg(null, vault, null)));

        String img = upload(p[0], JPEG, "image/jpeg", "partner");
        assertEquals(400, status("POST", "/api/partner/messages", p[0], msg("x".repeat(1001), img, null)));
        assertEquals(201, status("POST", "/api/partner/messages", p[0], msg(null, img, null)));
        assertEquals(409, status("POST", "/api/partner/messages", p[0], msg(null, img, null)));

        String clip = upload(p[0], WEBM, "audio/webm", "partner");
        for (Object bad : new Object[]{null, 0, 181, -3, 1.5, "9"}) {
            assertEquals(400, status("POST", "/api/partner/messages", p[0], msg(null, clip, bad)), String.valueOf(bad));
        }
        assertEquals(201, status("POST", "/api/partner/messages", p[0], msg(null, clip, 180)));
    }

    @Test
    void partnerUploadRules() throws Exception {
        U a = register("Alice");
        assertEquals(415, mvc.perform(multipart("/api/files").file(new MockMultipartFile("file", "f", "application/pdf", "%PDF-1".getBytes()))
                .param("purpose", "partner").header("Authorization", "Bearer " + a.token())).andReturn().getResponse().getStatus());
        byte[] big = new byte[5 * 1024 * 1024 + 1];
        System.arraycopy(JPEG, 0, big, 0, JPEG.length);
        assertEquals(413, mvc.perform(multipart("/api/files").file(new MockMultipartFile("file", "f", "image/jpeg", big))
                .param("purpose", "partner").header("Authorization", "Bearer " + a.token())).andReturn().getResponse().getStatus());
        byte[] webp = "RIFF....WEBPVP8 ".getBytes();
        upload(a, webp, "image/webp", "partner");
    }

    @Test
    void onlyThePartnerCanDownloadAndUnlinkRemovesFiles() throws Exception {
        U[] p = pair();
        U third = register("Cleo");
        String img = upload(p[0], JPEG, "image/jpeg", "partner");
        assertEquals(201, status("POST", "/api/partner/messages", p[0], msg(null, img, null)));

        for (U u : new U[]{p[0], p[1]}) {
            MvcResult r = call("GET", "/api/partner/files/" + img, u, null);
            assertEquals(200, r.getResponse().getStatus());
            assertArrayEquals(JPEG, r.getResponse().getContentAsByteArray());
            assertEquals("image/jpeg", r.getResponse().getContentType());
            assertTrue(r.getResponse().getHeader("Cache-Control").contains("no-store"));
        }
        assertEquals(404, status("GET", "/api/partner/files/" + img, third, null));
        assertEquals(404, status("GET", "/api/partner/files/" + UUID.randomUUID(), p[1], null));
        String unsent = upload(p[0], JPEG, "image/jpeg", "partner");
        assertEquals(404, status("GET", "/api/partner/files/" + unsent, p[1], null));

        assertEquals(204, status("DELETE", "/api/partner", p[1], null));
        assertEquals(404, status("GET", "/api/partner/files/" + img, p[0], null));
        assertFalse(attachments.existsById(UUID.fromString(img)));
        assertTrue(attachments.existsById(UUID.fromString(unsent)));
    }

    @Test
    void accountDeletionRemovesMessageFilesOfBothPartners() throws Exception {
        U[] p = pair();
        String a = upload(p[0], JPEG, "image/jpeg", "partner");
        String b = upload(p[1], WEBM, "audio/webm", "partner");
        assertEquals(201, status("POST", "/api/partner/messages", p[0], msg(null, a, null)));
        assertEquals(201, status("POST", "/api/partner/messages", p[1], msg(null, b, 5)));
        assertEquals(204, status("DELETE", "/api/me", p[0], null));
        assertFalse(attachments.existsById(UUID.fromString(a)));
        assertFalse(attachments.existsById(UUID.fromString(b)));
    }

    @Test
    void themeDefaultsToBlushIsPerPersonAndValidated() throws Exception {
        U[] p = pair();
        assertEquals("blush", json.readTree(call("GET", "/api/partner", p[0], null).getResponse().getContentAsString()).get("myTheme").asText());
        for (String t : new String[]{"blush", "bunny", "hearts", "flowers", "stars", "clouds", "strawberry", "mint"}) {
            MvcResult r = call("PUT", "/api/partner/theme", p[0], Map.of("theme", t));
            assertEquals(200, r.getResponse().getStatus());
            assertEquals(t, json.readTree(r.getResponse().getContentAsString()).get("theme").asText());
        }
        assertEquals("mint", json.readTree(call("GET", "/api/partner", p[0], null).getResponse().getContentAsString()).get("myTheme").asText());
        assertEquals("blush", json.readTree(call("GET", "/api/partner", p[1], null).getResponse().getContentAsString()).get("myTheme").asText());
        assertEquals(400, status("PUT", "/api/partner/theme", p[0], Map.of("theme", "neon")));
        assertEquals(400, status("PUT", "/api/partner/theme", p[0], Map.of("theme", 3)));
        assertEquals(400, status("PUT", "/api/partner/theme", p[0], Map.of()));
        assertEquals(404, status("PUT", "/api/partner/theme", register("Solo"), Map.of("theme", "mint")));
    }
}
