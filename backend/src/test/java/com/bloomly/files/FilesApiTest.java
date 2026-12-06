package com.bloomly.files;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Encrypted attachments API. The test quota equals the per-file maximum so one upload covers both boundaries. */
@SpringBootTest(properties = "bloomly.files.quota-bytes=10485760")
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class FilesApiTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AttachmentRepository repo;

    static byte[] withTail(byte[] prefix, String text) {
        byte[] tail = text.getBytes(StandardCharsets.UTF_8);
        byte[] result = Arrays.copyOf(prefix, prefix.length + tail.length);
        System.arraycopy(tail, 0, result, prefix.length, tail.length);
        return result;
    }

    static byte[] webm(String text) {
        return withTail(new byte[]{0x1A, 0x45, (byte) 0xDF, (byte) 0xA3}, text);
    }

    static byte[] jpeg(String text) {
        return withTail(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0}, text);
    }

    static byte[] png(String text) {
        return withTail(new byte[]{(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, text);
    }

    static byte[] webp(String text) {
        return withTail(new byte[]{'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' '}, text);
    }

    static byte[] pdf(String text) {
        return withTail("%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII), text);
    }

    static byte[] sizedPdf(int size) {
        byte[] prefix = "%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII);
        if (size < prefix.length) throw new IllegalArgumentException("size is smaller than the PDF signature");
        byte[] result = new byte[size];
        System.arraycopy(prefix, 0, result, 0, prefix.length);
        for (int i = prefix.length; i < result.length; i += 4096) result[i] = (byte) (i / 4096);
        return result;
    }

    static Stream<Arguments> vaultFiles() {
        return Stream.of(
                Arguments.of("scan.jpg", "image/jpeg", jpeg("VAULT_JPEG_PLAINTEXT")),
                Arguments.of("scan.png", "image/png", png("VAULT_PNG_PLAINTEXT")),
                Arguments.of("scan.webp", "image/webp", webp("VAULT_WEBP_PLAINTEXT")),
                Arguments.of("report.pdf", "application/pdf", pdf("VAULT_PDF_PLAINTEXT"))
        );
    }

    static Stream<Arguments> vaultMimeMismatches() {
        return Stream.of(
                Arguments.of("wrong.png", "image/png", jpeg("jpeg-as-png")),
                Arguments.of("wrong.jpg", "image/jpeg", png("png-as-jpeg")),
                Arguments.of("wrong.webp", "image/webp", pdf("pdf-as-webp")),
                Arguments.of("wrong.pdf", "application/pdf", webp("webp-as-pdf"))
        );
    }

    String[] user() throws Exception {
        String r = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("name", "T", "email", "u" + UUID.randomUUID() + "@example.com", "password", "password123"))))
                .andReturn().getResponse().getContentAsString();
        JsonNode n = json.readTree(r);
        return new String[]{n.get("token").asText(), n.at("/user/id").asText()};
    }

    ResultActions upload(String token, byte[] bytes, String type, String purpose) throws Exception {
        return upload(token, bytes, type, purpose, "my rec/../ording.webm");
    }

    ResultActions upload(String token, byte[] bytes, String type, String purpose, String filename) throws Exception {
        var b = multipart("/api/files").file(new MockMultipartFile("file", filename, type, bytes));
        if (purpose != null) b.param("purpose", purpose);
        return mvc.perform(b.header("Authorization", "Bearer " + token));
    }

    @Test
    void uploadListDownloadDelete() throws Exception {
        String t = user()[0];
        byte[] plain = webm("SECRET-PLAINTEXT-MARKER");
        String res = upload(t, plain, "audio/webm;codecs=opus", "voice").andExpect(status().isCreated())
                .andExpect(jsonPath("$.contentType").value("audio/webm"))
                .andExpect(jsonPath("$.sizeBytes").value(plain.length))
                .andExpect(jsonPath("$.purpose").value("voice"))
                .andExpect(jsonPath("$.originalName").value("ording.webm"))
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(res).get("id").asText();

        mvc.perform(get("/api/files").param("purpose", "voice").header("Authorization", "Bearer " + t))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(id))
                .andExpect(jsonPath("$[0].data").doesNotExist());
        mvc.perform(get("/api/files").param("purpose", "note").header("Authorization", "Bearer " + t))
                .andExpect(jsonPath("$.length()").value(0));

        var dl = mvc.perform(get("/api/files/" + id).header("Authorization", "Bearer " + t)).andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "audio/webm"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn().getResponse();
        assertArrayEquals(plain, dl.getContentAsByteArray());
        assertTrue(dl.getHeader("Content-Disposition").startsWith("inline"));

        Attachment row = repo.findById(UUID.fromString(id)).orElseThrow();
        assertEquals(12, row.getIv().length);
        assertFalse(Arrays.equals(plain, row.getData()));
        assertEquals(plain.length + 16, row.getData().length);
        assertFalse(new String(row.getData(), StandardCharsets.ISO_8859_1).contains("SECRET-PLAINTEXT-MARKER"));
        assertEquals(64, row.getSha256().length());

        mvc.perform(delete("/api/files/" + id).header("Authorization", "Bearer " + t)).andExpect(status().isNoContent());
        mvc.perform(get("/api/files/" + id).header("Authorization", "Bearer " + t)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/files/" + id).header("Authorization", "Bearer " + t)).andExpect(status().isNotFound());
    }

    @ParameterizedTest(name = "{1} is encrypted and round-trips for purpose=vault")
    @MethodSource("vaultFiles")
    void vaultAcceptsSupportedTypesWithEncryptedStorageAndMetadataOnlyLists(
            String filename, String contentType, byte[] plain) throws Exception {
        String token = user()[0];
        String response = upload(token, plain, contentType, "vault", filename)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.purpose").value("vault"))
                .andExpect(jsonPath("$.contentType").value(contentType))
                .andExpect(jsonPath("$.sizeBytes").value(plain.length))
                .andExpect(jsonPath("$.originalName").value(filename))
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(response).get("id").asText();

        String metadata = mvc.perform(get("/api/files").param("purpose", "vault")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(id))
                .andExpect(jsonPath("$[0].purpose").value("vault"))
                .andExpect(jsonPath("$[0].contentType").value(contentType))
                .andExpect(jsonPath("$[0].sizeBytes").value(plain.length))
                .andExpect(jsonPath("$[0].originalName").value(filename))
                .andExpect(jsonPath("$[0].createdAt").isNotEmpty())
                .andExpect(jsonPath("$[0].data").doesNotExist())
                .andExpect(jsonPath("$[0].iv").doesNotExist())
                .andExpect(jsonPath("$[0].sha256").doesNotExist())
                .andExpect(jsonPath("$[0].userId").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        assertFalse(metadata.contains("VAULT_"));

        var download = mvc.perform(get("/api/files/" + id).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", contentType))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn().getResponse();
        assertArrayEquals(plain, download.getContentAsByteArray());
        assertTrue(download.getHeader("Content-Disposition").startsWith("inline"));

        Attachment row = repo.findById(UUID.fromString(id)).orElseThrow();
        assertEquals("vault", row.getPurpose());
        assertEquals(12, row.getIv().length);
        assertEquals(plain.length + 16, row.getData().length);
        assertFalse(Arrays.equals(plain, row.getData()));
        assertFalse(new String(row.getData(), StandardCharsets.ISO_8859_1).contains("VAULT_"));
        assertEquals(64, row.getSha256().length());
    }

    @ParameterizedTest(name = "{1} rejects mismatched magic bytes")
    @MethodSource("vaultMimeMismatches")
    void vaultRejectsMimeAndMagicMismatch(String filename, String declaredType, byte[] bytes) throws Exception {
        String token = user()[0];
        upload(token, bytes, declaredType, "vault", filename)
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.code").value("unsupported_type"));
        mvc.perform(get("/api/files").param("purpose", "vault")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void vaultOwnershipPurposeFilteringAndVoiceNoteRemainUnchanged() throws Exception {
        String owner = user()[0];
        String other = user()[0];
        String vaultId = json.readTree(upload(owner, pdf("vault"), "application/pdf", "vault", "vault.pdf")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();
        String noteId = json.readTree(upload(owner, png("note"), "image/png", "note", "note.png")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();
        String voiceId = json.readTree(upload(owner, webm("voice"), "audio/webm", "voice", "voice.webm")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();

        mvc.perform(get("/api/files").param("purpose", "vault").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(vaultId));
        mvc.perform(get("/api/files").param("purpose", "note").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(noteId));
        mvc.perform(get("/api/files").param("purpose", "voice").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(voiceId));
        mvc.perform(get("/api/files").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(3));

        mvc.perform(get("/api/files").param("purpose", "vault").header("Authorization", "Bearer " + other))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get("/api/files/" + vaultId).header("Authorization", "Bearer " + other))
                .andExpect(status().isNotFound());
        mvc.perform(delete("/api/files/" + vaultId).header("Authorization", "Bearer " + other))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/files/" + vaultId).header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk());

        upload(owner, webm("audio"), "audio/webm", "vault", "audio.webm")
                .andExpect(status().isUnsupportedMediaType());
        upload(owner, png("image"), "image/png", "voice", "image.png")
                .andExpect(status().isUnsupportedMediaType());
    }

    @Test
    void otherUserGets404() throws Exception {
        String a = user()[0], b = user()[0];
        String id = json.readTree(upload(a, webm("x"), "audio/webm", "voice").andReturn().getResponse().getContentAsString()).get("id").asText();
        mvc.perform(get("/api/files/" + id).header("Authorization", "Bearer " + b)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/files/" + id).header("Authorization", "Bearer " + b)).andExpect(status().isNotFound());
        mvc.perform(get("/api/files").header("Authorization", "Bearer " + b)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get("/api/files/" + id)).andExpect(status().isUnauthorized());
    }

    @Test
    void rejectsBadInput() throws Exception {
        String t = user()[0];
        upload(t, webm("x"), "audio/webm", "vault").andExpect(status().isUnsupportedMediaType()).andExpect(jsonPath("$.code").value("unsupported_type"));
        upload(t, webm("x"), "text/plain", "voice").andExpect(status().isUnsupportedMediaType());
        // declared ogg but webm bytes
        upload(t, webm("x"), "audio/ogg", "voice").andExpect(status().isUnsupportedMediaType()).andExpect(jsonPath("$.code").value("unsupported_type"));
        upload(t, webm("x"), "audio/webm", "secrets").andExpect(status().isBadRequest());
        upload(t, webm("x"), "audio/webm", null).andExpect(status().isBadRequest());
        upload(t, new byte[0], "audio/webm", "voice").andExpect(status().isBadRequest());
        mvc.perform(get("/api/files").param("purpose", "zzz").header("Authorization", "Bearer " + t)).andExpect(status().isBadRequest());
    }

    @Test
    void magicBytesPerType() {
        assertTrue(FileTypes.matchesMagic(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0}, "image/jpeg"));
        assertTrue(FileTypes.matchesMagic(new byte[]{(byte) 0x89, 'P', 'N', 'G', 0}, "image/png"));
        assertTrue(FileTypes.matchesMagic("%PDF-1.4".getBytes(), "application/pdf"));
        assertTrue(FileTypes.matchesMagic("....ftypM4A ".getBytes(), "audio/mp4"));
        assertTrue(FileTypes.matchesMagic("ID3\u0004".getBytes(), "audio/mpeg"));
        assertTrue(FileTypes.matchesMagic("RIFF....WAVEfmt ".getBytes(), "audio/wav"));
        assertFalse(FileTypes.matchesMagic("RIFF....WAVEfmt ".getBytes(), "image/webp"));
        assertTrue(FileTypes.matchesMagic("RIFF....WEBPVP8 ".getBytes(), "image/webp"));
        assertTrue(FileTypes.matchesMagic(new byte[]{(byte) 0xFF, (byte) 0xF1, 0}, "audio/aac"));
        assertFalse(FileTypes.matchesMagic(new byte[]{1}, "audio/ogg"));
    }

    @Test
    void vaultSizeAndConfiguredQuotaBoundaries() throws Exception {
        String fullUser = user()[0];
        byte[] exact = sizedPdf((int) FileTypes.MAX_BYTES);
        String id = json.readTree(upload(fullUser, exact, "application/pdf", "vault", "ten-mib.pdf")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.sizeBytes").value(FileTypes.MAX_BYTES))
                .andReturn().getResponse().getContentAsString()).get("id").asText();
        Attachment stored = repo.findById(UUID.fromString(id)).orElseThrow();
        assertEquals(FileTypes.MAX_BYTES, stored.getSizeBytes());
        assertEquals(FileTypes.MAX_BYTES + 16, stored.getData().length);

        upload(fullUser, pdf("quota"), "application/pdf", "vault", "second.pdf")
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("quota_exceeded"));

        String overUser = user()[0];
        upload(overUser, sizedPdf((int) FileTypes.MAX_BYTES + 1), "application/pdf", "vault", "over.pdf")
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("too_large"));

        upload(user()[0], pdf("separate quota"), "application/pdf", "vault", "other-user.pdf")
                .andExpect(status().isCreated());
    }

    @Test
    void exportListsVaultMetadataAndAccountDeleteRemovesOnlyOwnedFiles() throws Exception {
        String[] owner = user();
        String[] other = user();
        String vaultId = json.readTree(upload(owner[0], pdf("OWNER_VAULT_PLAINTEXT"), "application/pdf", "vault", "owner.pdf")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();
        String noteId = json.readTree(upload(owner[0], png("OWNER_NOTE_PLAINTEXT"), "image/png", "note", "owner-note.png")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();
        String foreignId = json.readTree(upload(other[0], pdf("OTHER_VAULT_PLAINTEXT"), "application/pdf", "vault", "other.pdf")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText();

        String export = mvc.perform(get("/api/export").header("Authorization", "Bearer " + owner[0]))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attachments.length()").value(2))
                .andReturn().getResponse().getContentAsString();
        JsonNode attachments = json.readTree(export).get("attachments");
        Set<String> exportedIds = new HashSet<>();
        attachments.forEach(attachment -> {
            exportedIds.add(attachment.get("id").asText());
            assertFalse(attachment.has("data"));
            assertFalse(attachment.has("iv"));
            assertFalse(attachment.has("sha256"));
            assertFalse(attachment.has("userId"));
        });
        assertEquals(Set.of(vaultId, noteId), exportedIds);
        assertFalse(export.contains(foreignId));
        assertFalse(export.contains("OWNER_VAULT_PLAINTEXT"));
        assertFalse(export.contains("OWNER_NOTE_PLAINTEXT"));

        mvc.perform(delete("/api/me").header("Authorization", "Bearer " + owner[0])).andExpect(status().isNoContent());
        assertTrue(repo.findById(UUID.fromString(vaultId)).isEmpty());
        assertTrue(repo.findById(UUID.fromString(noteId)).isEmpty());
        assertTrue(repo.findById(UUID.fromString(foreignId)).isPresent());
    }

    @Test
    void safeNames() {
        assertEquals("file", FilesController.safeName(null));
        assertEquals("file", FilesController.safeName(".."));
        assertEquals("a_b_.mp3", FilesController.safeName("C:\\x\\a\"b<.mp3"));
        assertEquals(200, FilesController.safeName("n".repeat(300)).length());
    }

    @Test
    void cryptoRejectsWrongKeyLengthAndBindsId() {
        assertThrows(IllegalStateException.class, () -> new FileCrypto("c2hvcnQ="));
        assertThrows(IllegalStateException.class, () -> new FileCrypto("!!!"));
        FileCrypto c = new FileCrypto(java.util.Base64.getEncoder().encodeToString(new byte[32]));
        UUID id = UUID.randomUUID();
        byte[] iv = c.newIv();
        byte[] enc = c.encrypt(id, iv, "abc".getBytes());
        assertEquals("abc", new String(c.decrypt(id, iv, enc)));
        assertThrows(IllegalStateException.class, () -> c.decrypt(UUID.randomUUID(), iv, enc));
    }
}
