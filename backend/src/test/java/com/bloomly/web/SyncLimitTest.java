// Feature: phase-10-polish-release, Property 11: The Sync_API caps items at 100 and stays idempotent
package com.bloomly.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Property 11: for at most 100 valid items the Sync_API creates records and an identical repeat
 * creates none and returns the same ids; for more than 100 items it returns 400 naming
 * {@code items} and stores nothing.
 *
 * <p><b>Validates: Requirements 16.1, 16.2, 16.3, 16.4, 27.17</b>
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class SyncLimitTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private JsonNode read(MvcResult r) throws Exception {
        return json.readTree(r.getResponse().getContentAsString());
    }

    private String register() throws Exception {
        String email = "sync" + UUID.randomUUID() + "@example.com";
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("name", "Sync", "email", email, "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        return read(r).get("token").asText();
    }

    private Map<String, Object> batch(int size) {
        List<Map<String, Object>> items = new ArrayList<>(size);
        String prefix = "sync-limit-" + UUID.randomUUID() + "-";
        for (int i = 0; i < size; i++) {
            items.add(Map.of("type", "water", "clientId", prefix + i, "date", "2025-05-01",
                    "data", Map.of("ml", 250)));
        }
        return Map.of("items", items);
    }

    private MvcResult sync(String token, Map<String, Object> req) throws Exception {
        return mvc.perform(post("/api/records/sync").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(req))).andReturn();
    }

    private int waterCount(String token) throws Exception {
        return read(mvc.perform(get("/api/records/water").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn()).size();
    }

    private static List<String> ids(JsonNode res) {
        List<String> ids = new ArrayList<>();
        res.get("records").forEach(r -> ids.add(r.get("id").asText()));
        return ids;
    }

    @ParameterizedTest(name = "{0} items are accepted and an identical repeat is idempotent")
    @ValueSource(ints = {1, 25, 99, 100})
    void batchesUpToOneHundredAreAcceptedAndIdempotent(int size) throws Exception {
        String token = register();
        Map<String, Object> req = batch(size);

        MvcResult first = sync(token, req);
        assertEquals(200, first.getResponse().getStatus(), first.getResponse().getContentAsString());
        List<String> firstIds = ids(read(first));
        assertEquals(size, firstIds.size());
        assertEquals(size, firstIds.stream().distinct().count());
        assertEquals(size, waterCount(token));

        MvcResult second = sync(token, req);
        assertEquals(200, second.getResponse().getStatus(), second.getResponse().getContentAsString());
        assertEquals(firstIds, ids(read(second)));
        assertEquals(size, waterCount(token));
    }

    @ParameterizedTest(name = "{0} items are rejected with 400 naming items and nothing stored")
    @ValueSource(ints = {101, 150})
    void batchesOverOneHundredAreRejectedAndStoreNothing(int size) throws Exception {
        String token = register();
        assertEquals(0, waterCount(token));

        MvcResult r = sync(token, batch(size));
        assertEquals(400, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        assertTrue(read(r).get("error").asText().contains("items"), r.getResponse().getContentAsString());
        assertEquals(0, waterCount(token));
    }
}
