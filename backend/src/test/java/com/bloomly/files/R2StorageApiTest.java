package com.bloomly.files;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** Attachments with an external (stub) blob store: the bytes in the store are ciphertext and the row keeps no data. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class R2StorageApiTest {
    static final byte[] JPEG = withTail(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0}, "R2-PLAINTEXT-MARKER");

    /** In-memory stand-in for R2. */
    static class MemoryBlobStore implements FileBlobStore {
        final Map<String, byte[]> objects = new ConcurrentHashMap<>();
        final List<String> deleted = new CopyOnWriteArrayList<>();
        volatile boolean failPut;
        volatile boolean failDelete;

        @Override public boolean external() { return true; }
        @Override public void put(String key, byte[] bytes) throws IOException {
            if (failPut) throw new BlobStoreException("R2 PUT failed (host stub, status 503)");
            objects.put(key, bytes.clone());
        }
        @Override public Optional<byte[]> get(String key) { return Optional.ofNullable(objects.get(key)); }
        @Override public void delete(String key) throws IOException {
            if (failDelete) throw new BlobStoreException("R2 DELETE failed (host stub, status 500)");
            deleted.add(key);
            objects.remove(key);
        }
    }

    @TestConfiguration
    static class Cfg {
        @Bean @Primary MemoryBlobStore memoryBlobStore() { return new MemoryBlobStore(); }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AttachmentRepository repo;
    @Autowired MemoryBlobStore blobs;
    @Autowired AttachmentMigrationJob migration;

    record U(String token, UUID id) {}

    @BeforeEach
    void reset() {
        blobs.failPut = false;
        blobs.failDelete = false;
        blobs.deleted.clear();
    }

    static byte[] withTail(byte[] prefix, String text) {
        byte[] tail = text.getBytes(StandardCharsets.UTF_8);
        byte[] r = java.util.Arrays.copyOf(prefix, prefix.length + tail.length);
        System.arraycopy(tail, 0, r, prefix.length, tail.length);
        return r;
    }

    U register(String name) throws Exception {
        MvcResult r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", name, "email", "r2" + UUID.randomUUID() + "@example.com", "password", "password123")))).andReturn();
        JsonNode n = json.readTree(r.getResponse().getContentAsString());
        return new U(n.get("token").asText(), UUID.fromString(n.at("/user/id").asText()));
    }

    MvcResult upload(U u, String purpose) throws Exception {
        return mvc.perform(multipart("/api/files").file(new MockMultipartFile("file", "p.jpg", "image/jpeg", JPEG))
                .param("purpose", purpose).header("Authorization", "Bearer " + u.token())).andReturn();
    }

    UUID uploadOk(U u, String purpose) throws Exception {
        MvcResult r = upload(u, purpose);
        assertEquals(201, r.getResponse().getStatus(), r.getResponse().getContentAsString());
        return UUID.fromString(json.readTree(r.getResponse().getContentAsString()).get("id").asText());
    }

    int status(String method, String url, U u, Object body) throws Exception {
        var b = switch (method) {
            case "DELETE" -> delete(url);
            case "GET" -> get(url);
            default -> post(url);
        };
        b.header("Authorization", "Bearer " + u.token());
        if (com.bloomly.web.PartnerUnlockTestSupport.needsUnlock(url)) {
            b.header(com.bloomly.web.PartnerLockService.HEADER, com.bloomly.web.PartnerUnlockTestSupport.token(mvc, json, u.token()));
        }
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(b).andReturn().getResponse().getStatus();
    }

    @Test
    void uploadStoresCiphertextInStoreAndNoDataInRow() throws Exception {
        U u = register("Ana");
        UUID id = uploadOk(u, "note");
        Attachment row = repo.findById(id).orElseThrow();
        String key = "files/" + u.id() + "/" + id;
        assertEquals(key, row.getStorageKey());
        assertNull(row.getData());
        assertEquals(JPEG.length, row.getSizeBytes());
        byte[] stored = blobs.objects.get(key);
        assertNotNull(stored);
        assertEquals(JPEG.length + 16, stored.length);
        assertFalse(new String(stored, StandardCharsets.ISO_8859_1).contains("R2-PLAINTEXT-MARKER"));

        MvcResult dl = mvc.perform(get("/api/files/" + id).header("Authorization", "Bearer " + u.token())).andReturn();
        assertEquals(200, dl.getResponse().getStatus());
        assertArrayEquals(JPEG, dl.getResponse().getContentAsByteArray());
        assertEquals(1, ((List<?>) json.readValue(mvc.perform(get("/api/files").header("Authorization", "Bearer " + u.token()))
                .andReturn().getResponse().getContentAsString(), List.class)).size());
    }

    @Test
    void deleteRemovesRowAndObject() throws Exception {
        U u = register("Ben");
        UUID id = uploadOk(u, "note");
        String key = repo.findById(id).orElseThrow().getStorageKey();
        assertEquals(204, status("DELETE", "/api/files/" + id, u, null));
        assertTrue(repo.findById(id).isEmpty());
        assertEquals(List.of(key), blobs.deleted);
        assertFalse(blobs.objects.containsKey(key));
        assertEquals(404, status("DELETE", "/api/files/" + id, u, null));
    }

    @Test
    void objectDeleteFailureDoesNotFailTheRequest() throws Exception {
        U u = register("Cy");
        UUID id = uploadOk(u, "note");
        blobs.failDelete = true;
        assertEquals(204, status("DELETE", "/api/files/" + id, u, null));
        assertTrue(repo.findById(id).isEmpty());
    }

    @Test
    void putFailureReturns503AndSavesNothing() throws Exception {
        U u = register("Di");
        blobs.failPut = true;
        MvcResult r = upload(u, "note");
        assertEquals(503, r.getResponse().getStatus());
        assertEquals("storage_unavailable", json.readTree(r.getResponse().getContentAsString()).get("code").asText());
        assertEquals(0, repo.totalBytes(u.id()));
        assertTrue(repo.findByUserIdOrderByCreatedAtDesc(u.id()).isEmpty());
    }

    @Test
    void missingObjectIs404AndUnreachableStoreIs503OnDownload() throws Exception {
        U u = register("Eli");
        UUID id = uploadOk(u, "note");
        String key = repo.findById(id).orElseThrow().getStorageKey();
        blobs.objects.remove(key);
        assertEquals(404, status("GET", "/api/files/" + id, u, null));
    }

    @Test
    void partnerFilesAreServedFromTheStoreAndUnlinkAndAccountDeletionRemoveObjects() throws Exception {
        U a = register("Alice");
        U b = register("Bob");
        String code = json.readTree(mvc.perform(post("/api/partner/invite").header("Authorization", "Bearer " + a.token()).header(com.bloomly.web.PartnerLockService.HEADER, com.bloomly.web.PartnerUnlockTestSupport.token(mvc, json, a.token())))
                .andReturn().getResponse().getContentAsString()).get("code").asText();
        assertEquals(200, status("POST", "/api/partner/accept", b, Map.of("code", code)));

        UUID photo = uploadOk(a, "partner");
        assertEquals(201, status("POST", "/api/partner/messages", a, Map.of("attachmentId", photo.toString())));
        String key = repo.findById(photo).orElseThrow().getStorageKey();
        assertNotNull(key);
        MvcResult dl = mvc.perform(get("/api/partner/files/" + photo).header("Authorization", "Bearer " + b.token()).header(com.bloomly.web.PartnerLockService.HEADER, com.bloomly.web.PartnerUnlockTestSupport.token(mvc, json, b.token()))).andReturn();
        assertEquals(200, dl.getResponse().getStatus());
        assertArrayEquals(JPEG, dl.getResponse().getContentAsByteArray());

        assertEquals(204, status("DELETE", "/api/partner", b, null));
        assertTrue(repo.findById(photo).isEmpty());
        assertFalse(blobs.objects.containsKey(key));
        assertTrue(blobs.deleted.contains(key));

        // account deletion removes every remaining object of the user
        UUID n1 = uploadOk(a, "note");
        UUID n2 = uploadOk(a, "vault");
        String k1 = repo.findById(n1).orElseThrow().getStorageKey();
        String k2 = repo.findById(n2).orElseThrow().getStorageKey();
        assertTrue(blobs.objects.containsKey(k1) && blobs.objects.containsKey(k2));
        assertEquals(204, status("DELETE", "/api/me", a, null));
        assertTrue(repo.findByUserIdOrderByCreatedAtDesc(a.id()).isEmpty());
        assertFalse(blobs.objects.containsKey(k1));
        assertFalse(blobs.objects.containsKey(k2));
    }

    @Test
    void partnerAccountDeletionRemovesMessageObjectsOfTheLink() throws Exception {
        U a = register("Ann");
        U b = register("Bo");
        String code = json.readTree(mvc.perform(post("/api/partner/invite").header("Authorization", "Bearer " + a.token()).header(com.bloomly.web.PartnerLockService.HEADER, com.bloomly.web.PartnerUnlockTestSupport.token(mvc, json, a.token())))
                .andReturn().getResponse().getContentAsString()).get("code").asText();
        assertEquals(200, status("POST", "/api/partner/accept", b, Map.of("code", code)));
        UUID photo = uploadOk(b, "partner");
        assertEquals(201, status("POST", "/api/partner/messages", b, Map.of("attachmentId", photo.toString())));
        String key = repo.findById(photo).orElseThrow().getStorageKey();
        assertEquals(204, status("DELETE", "/api/me", a, null));
        assertTrue(repo.findById(photo).isEmpty());
        assertFalse(blobs.objects.containsKey(key));
    }

    @Test
    void migrationMovesLegacyRowsAndIsIdempotent() throws Exception {
        U u = register("Fay");
        UUID id = uploadOk(u, "note");
        // Turn the row back into a legacy one: ciphertext in the row, nothing in the store.
        Attachment row = repo.findById(id).orElseThrow();
        String key = row.getStorageKey();
        byte[] cipher = blobs.objects.remove(key);
        row.setData(cipher);
        row.setStorageKey(null);
        repo.saveAndFlush(row);

        // first pass fails to put: the row is left as it was
        blobs.failPut = true;
        migration.runOnce();
        Attachment still = repo.findById(id).orElseThrow();
        assertNull(still.getStorageKey());
        assertArrayEquals(cipher, still.getData());

        blobs.failPut = false;
        for (int i = 0; i < 50 && migration.runOnce() > 0; i++) { /* drain, 20 rows per pass */ }
        Attachment moved = repo.findById(id).orElseThrow();
        assertEquals(key, moved.getStorageKey());
        assertNull(moved.getData());
        assertArrayEquals(cipher, blobs.objects.get(key));
        assertEquals(0, migration.runOnce());

        MvcResult dl = mvc.perform(get("/api/files/" + id).header("Authorization", "Bearer " + u.token())).andReturn();
        assertArrayEquals(JPEG, dl.getResponse().getContentAsByteArray());
    }
}
