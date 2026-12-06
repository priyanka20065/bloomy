package com.bloomly;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Phase 8 privacy lifecycle: export contents, JWT enforcement, and account deletion.
 * Validates Requirements 1.6, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
@Import(CarePrivacyLifecycleTest.FixedClockConfig.class)
class CarePrivacyLifecycleTest {

    private static final Instant NOW = Instant.parse("2026-03-15T12:00:00Z");
    private static final LocalDate TODAY = LocalDate.ofInstant(NOW, ZoneOffset.UTC);
    private static final List<String> CARE_TYPES =
            List.of("medicine", "medicine_log", "medical_history", "vault_item");
    private static final Set<String> FILE_VIEW_FIELDS =
            Set.of("id", "purpose", "contentType", "sizeBytes", "originalName", "createdAt");

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired RecRepository records;
    @Autowired AttachmentRepository attachments;

    record Session(String token, UUID userId) {}

    /** Everything one user owns after {@link #seed}: record ids by type plus attachment ids and plaintexts. */
    record Seeded(Map<String, UUID> recordIds, UUID vaultFileId, byte[] vaultPlain,
                  UUID noteFileId, byte[] notePlain) {}

    @Test
    void exportIncludesPhaseEightAndLegacyDataWithMetadataOnlyAttachments() throws Exception {
        Session owner = register();
        Session other = register();
        Seeded mine = seed(owner, "OWNER");
        Seeded theirs = seed(other, "OTHER");

        String export = mvc.perform(auth(get("/api/export"), owner))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        JsonNode root = json.readTree(export);

        JsonNode profile = root.at("/user/profile");
        assertEquals(json.valueToTree(List.of("Iron OWNER", "Vitamin D")), profile.get("medicines"));
        assertEquals(json.valueToTree(List.of("PCOS")), profile.get("conditions"));
        assertEquals(json.valueToTree(List.of("Pollen")), profile.get("allergies"));

        Map<String, String> exportedTypes = new HashMap<>();
        root.get("records").forEach(r -> exportedTypes.put(r.get("id").asText(), r.get("type").asText()));
        Map<String, String> expectedTypes = new HashMap<>();
        mine.recordIds().forEach((type, id) -> expectedTypes.put(id.toString(), type));
        assertEquals(expectedTypes, exportedTypes);
        for (JsonNode r : root.get("records")) {
            if (r.get("type").asText().equals("vault_item")) {
                assertEquals(json.valueToTree(List.of(mine.vaultFileId().toString())), r.at("/data/fileIds"));
            }
            if (r.get("type").asText().equals("med_log")) {
                assertEquals("Iron OWNER", r.at("/data/name").asText());
            }
        }

        Set<String> exportedFiles = new HashSet<>();
        for (JsonNode file : root.get("attachments")) {
            assertEquals(FILE_VIEW_FIELDS, fieldNames(file));
            exportedFiles.add(file.get("id").asText());
            if (file.get("id").asText().equals(mine.vaultFileId().toString())) {
                assertEquals("vault", file.get("purpose").asText());
                assertEquals("application/pdf", file.get("contentType").asText());
                assertEquals(mine.vaultPlain().length, file.get("sizeBytes").asLong());
                assertEquals("owner-report.pdf", file.get("originalName").asText());
            }
        }
        assertEquals(Set.of(mine.vaultFileId().toString(), mine.noteFileId().toString()), exportedFiles);

        for (UUID fileId : List.of(mine.vaultFileId(), mine.noteFileId())) {
            Attachment row = attachments.findById(fileId).orElseThrow();
            assertFalse(export.contains(Base64.getEncoder().encodeToString(row.getData())));
            assertFalse(export.contains(Base64.getEncoder().encodeToString(row.getIv())));
            assertFalse(export.contains(row.getSha256()));
        }
        for (byte[] plain : List.of(mine.vaultPlain(), mine.notePlain())) {
            assertFalse(export.contains(Base64.getEncoder().encodeToString(plain)));
        }
        assertFalse(export.contains("OWNER_VAULT_PLAINTEXT"));
        assertFalse(export.contains("OWNER_NOTE_PLAINTEXT"));

        assertFalse(export.contains(other.userId().toString()));
        assertFalse(export.contains(theirs.vaultFileId().toString()));
        theirs.recordIds().values().forEach(id -> assertFalse(export.contains(id.toString())));
    }

    @Test
    void everyPhaseEightRecordAndFilesRequestRequiresValidJwt() throws Exception {
        Session owner = register();
        Seeded seeded = seed(owner, "JWT");
        int recordCount = records.findByUserIdOrderByCreatedAtAsc(owner.userId()).size();
        String body = json.writeValueAsString(envelope(null, Map.of("name", "x")));

        for (String bad : new String[]{null, "Bearer not-a-jwt", "Bearer " + tamperSignature(owner.token())}) {
            List<MockHttpServletRequestBuilder> plain = new ArrayList<>();
            for (String type : CARE_TYPES) {
                UUID id = seeded.recordIds().get(type);
                plain.add(get("/api/records/" + type));
                plain.add(post("/api/records/" + type).contentType(MediaType.APPLICATION_JSON).content(body));
                plain.add(put("/api/records/" + type + "/" + id).contentType(MediaType.APPLICATION_JSON).content(body));
                plain.add(delete("/api/records/" + type + "/" + id));
                plain.add(post("/api/records/sync").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("items", List.of(
                                Map.of("type", type, "clientId", "jwt-" + UUID.randomUUID(), "data", Map.of()))))));
            }
            plain.add(get("/api/files").param("purpose", "vault"));
            plain.add(get("/api/files/" + seeded.vaultFileId()));
            plain.add(delete("/api/files/" + seeded.vaultFileId()));
            plain.add(get("/api/export"));
            plain.add(delete("/api/me"));

            List<RequestBuilder> requests = new ArrayList<>();
            for (MockHttpServletRequestBuilder request : plain) {
                if (bad != null) request.header("Authorization", bad);
                requests.add(request);
            }
            var fileUpload = multipart("/api/files").file(new MockMultipartFile(
                    "file", "x.pdf", "application/pdf", pdf("UNAUTH")));
            fileUpload.param("purpose", "vault");
            if (bad != null) fileUpload.header("Authorization", bad);
            requests.add(fileUpload);

            for (RequestBuilder request : requests) {
                MvcResult result = mvc.perform(request).andReturn();
                assertEquals(401, result.getResponse().getStatus(), result.getRequest().getMethod() + " "
                        + result.getRequest().getRequestURI() + " with header " + (bad == null ? "none" : bad));
            }
        }

        assertEquals(recordCount, records.findByUserIdOrderByCreatedAtAsc(owner.userId()).size());
        seeded.recordIds().values().forEach(id -> assertTrue(records.findById(id).isPresent()));
        assertEquals(2, attachments.findByUserIdOrderByCreatedAtDesc(owner.userId()).size());
        mvc.perform(auth(get("/api/me"), owner)).andExpect(status().isOk());
    }

    @Test
    void accountDeletionRemovesOnlyThatUsersPhaseEightRecordsAndFiles() throws Exception {
        Session doomed = register();
        Session survivor = register();
        Seeded gone = seed(doomed, "DOOMED");
        Seeded kept = seed(survivor, "SURVIVOR");

        mvc.perform(auth(delete("/api/me"), doomed)).andExpect(status().isNoContent());

        assertTrue(records.findByUserIdOrderByCreatedAtAsc(doomed.userId()).isEmpty());
        gone.recordIds().values().forEach(id -> assertTrue(records.findById(id).isEmpty()));
        assertTrue(attachments.findByUserIdOrderByCreatedAtDesc(doomed.userId()).isEmpty());
        assertTrue(attachments.findById(gone.vaultFileId()).isEmpty());
        assertTrue(attachments.findById(gone.noteFileId()).isEmpty());
        mvc.perform(auth(get("/api/me"), doomed)).andExpect(status().isUnauthorized());
        mvc.perform(auth(get("/api/export"), doomed)).andExpect(status().isUnauthorized());
        // Phase 10 (Req 23.1): a deleted user's token authenticates nobody, so the file fetch is 401, not 404.
        mvc.perform(auth(get("/api/files/" + gone.vaultFileId()), doomed)).andExpect(status().isUnauthorized());

        for (Map.Entry<String, UUID> entry : kept.recordIds().entrySet()) {
            JsonNode list = read(mvc.perform(auth(get("/api/records/" + entry.getKey()), survivor))
                    .andExpect(status().isOk()).andReturn());
            assertEquals(1, list.size(), entry.getKey());
            assertEquals(entry.getValue().toString(), list.get(0).get("id").asText());
        }
        byte[] vault = mvc.perform(auth(get("/api/files/" + kept.vaultFileId()), survivor))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        assertArrayEquals(kept.vaultPlain(), vault);
        byte[] note = mvc.perform(auth(get("/api/files/" + kept.noteFileId()), survivor))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        assertArrayEquals(kept.notePlain(), note);

        JsonNode export = read(mvc.perform(auth(get("/api/export"), survivor))
                .andExpect(status().isOk()).andReturn());
        assertEquals(kept.recordIds().size(), export.get("records").size());
        assertEquals(2, export.get("attachments").size());
        assertEquals("Iron SURVIVOR", export.at("/user/profile/medicines/0").asText());
    }

    /** Seeds legacy profile arrays, a med_log row, one record of each Phase 8 type, a vault file, and a note file. */
    private Seeded seed(Session session, String marker) throws Exception {
        mvc.perform(auth(patch("/api/me/profile"), session).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "medicines", List.of("Iron " + marker, "Vitamin D"),
                                "conditions", List.of("PCOS"),
                                "allergies", List.of("Pollen")))))
                .andExpect(status().isOk());

        byte[] vaultPlain = pdf(marker + "_VAULT_PLAINTEXT");
        UUID vaultFileId = upload(session, vaultPlain, "application/pdf", "vault",
                marker.toLowerCase() + "-report.pdf");
        byte[] notePlain = png(marker + "_NOTE_PLAINTEXT");
        UUID noteFileId = upload(session, notePlain, "image/png", "note", "note.png");

        Map<String, UUID> ids = new LinkedHashMap<>();
        ids.put("med_log", create(session, "med_log", TODAY.minusDays(1),
                mutable("name", "Iron " + marker, "time", "08:00", "status", "taken")));
        UUID medicineId = create(session, "medicine", null, mutable(
                "name", "Daily support", "kind", "supplement", "scheduleMode", "as_needed", "status", "active"));
        ids.put("medicine", medicineId);
        ids.put("medicine_log", create(session, "medicine_log", TODAY, mutable(
                "medicineId", medicineId.toString(), "status", "taken",
                "loggedAt", NOW.minusSeconds(30).toString())));
        ids.put("medical_history", create(session, "medical_history", null, mutable(
                "kind", "condition", "title", "Seasonal history", "archived", false, "source", "user_entered")));
        ids.put("vault_item", create(session, "vault_item", null, mutable(
                "title", "Insurance document", "category", "insurance", "favorite", false,
                "archived", false, "fileIds", List.of(vaultFileId.toString()))));
        return new Seeded(ids, vaultFileId, vaultPlain, noteFileId, notePlain);
    }

    private Session register() throws Exception {
        MvcResult result = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "name", "Privacy Test",
                                "email", "privacy-" + UUID.randomUUID() + "@example.com",
                                "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        JsonNode response = read(result);
        return new Session(response.get("token").asText(), UUID.fromString(response.at("/user/id").asText()));
    }

    private UUID create(Session session, String type, LocalDate date, Map<String, Object> data) throws Exception {
        MvcResult result = mvc.perform(auth(post("/api/records/" + type), session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(envelope(date, data))))
                .andReturn();
        assertEquals(200, result.getResponse().getStatus(), type + ": " + result.getResponse().getContentAsString());
        return UUID.fromString(read(result).get("id").asText());
    }

    private UUID upload(Session session, byte[] bytes, String type, String purpose, String name) throws Exception {
        var request = multipart("/api/files").file(new MockMultipartFile("file", name, type, bytes));
        request.param("purpose", purpose);
        request.header("Authorization", "Bearer " + session.token());
        MvcResult result = mvc.perform(request).andExpect(status().isCreated()).andReturn();
        return UUID.fromString(read(result).get("id").asText());
    }

    /** Changes one character inside the signature so it no longer matches the header and payload. */
    private static String tamperSignature(String token) {
        int index = token.lastIndexOf('.') + 5;
        char replacement = token.charAt(index) == 'A' ? 'B' : 'A';
        return token.substring(0, index) + replacement + token.substring(index + 1);
    }

    private static Map<String, Object> envelope(LocalDate date, Map<String, Object> data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("date", date == null ? null : date.toString());
        body.put("data", data);
        return body;
    }

    private static byte[] pdf(String text) {
        return concat("%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII), text);
    }

    private static byte[] png(String text) {
        return concat(new byte[]{(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, text);
    }

    private static byte[] concat(byte[] prefix, String text) {
        byte[] tail = text.getBytes(StandardCharsets.UTF_8);
        byte[] result = Arrays.copyOf(prefix, prefix.length + tail.length);
        System.arraycopy(tail, 0, result, prefix.length, tail.length);
        return result;
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < entries.length; i += 2) result.put((String) entries[i], entries[i + 1]);
        return result;
    }

    private static <T extends MockHttpServletRequestBuilder> T auth(T request, Session session) {
        request.header("Authorization", "Bearer " + session.token());
        return request;
    }

    private JsonNode read(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }

    private static Set<String> fieldNames(JsonNode node) {
        Set<String> names = new HashSet<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class FixedClockConfig {
        @Bean
        @Primary
        Clock carePrivacyLifecycleClock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }
}
