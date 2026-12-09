package com.bloomly.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Lets partner tests obtain (and cache per session token) a Partner unlock token. */
public final class PartnerUnlockTestSupport {
    public static final String PASSWORD = "partner-pass";
    private static final Map<String, String> CACHE = new ConcurrentHashMap<>();

    private PartnerUnlockTestSupport() {}

    /** True for the lock endpoints themselves, which never take the unlock header. */
    public static boolean needsUnlock(String url) {
        return (url.equals("/api/partner") || url.startsWith("/api/partner/")) && !url.startsWith("/api/partner/lock");
    }

    /** Sets the Partner password on first use, otherwise unlocks, and returns the unlock token. */
    public static String token(MockMvc mvc, ObjectMapper json, String bearer) throws Exception {
        String cached = CACHE.get(bearer);
        if (cached != null) return cached;
        String body = json.writeValueAsString(Map.of("password", PASSWORD));
        MvcResult r = mvc.perform(post("/api/partner/lock").header("Authorization", "Bearer " + bearer)
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
        if (r.getResponse().getStatus() == 409) {
            r = mvc.perform(post("/api/partner/lock/unlock").header("Authorization", "Bearer " + bearer)
                    .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
        }
        if (r.getResponse().getStatus() / 100 != 2) {
            throw new IllegalStateException("could not unlock partner area: " + r.getResponse().getStatus());
        }
        String t = json.readTree(r.getResponse().getContentAsString()).get("token").asText();
        CACHE.put(bearer, t);
        return t;
    }

    public static void forget(String bearer) {
        CACHE.remove(bearer);
    }
}
