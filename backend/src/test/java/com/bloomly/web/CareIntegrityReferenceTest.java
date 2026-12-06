package com.bloomly.web;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.LocalDate;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Feature: phase-8-medical-care, Property 14: Backend references reveal no cross-user or missing-object distinction.
 *
 * **Validates: Requirements 1.6, 4.3, 9.11, 12.1-12.3, 12.5-12.9,
 * 12.13, 14.1, 18.13-18.15**
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class CareIntegrityReferenceTest {

    private static final LocalDate RECORD_DATE = LocalDate.of(2020, 1, 2);
    private static final String LOGGED_AT = "2020-01-02T10:15:30Z";
    private static final String UNKNOWN_MEDICINE =
            "medicineId does not identify an owned medicine";
    private static final String UNKNOWN_VAULT_FILE =
            "fileIds contains a file that is not owned by the current user";
    private static final String WRONG_VAULT_PURPOSE =
            "fileIds must reference purpose vault";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired RecRepository records;
    @Autowired AttachmentRepository attachments;

    enum WriteEndpoint {
        CREATE,
        UPDATE,
        SYNC
    }

    enum MedicineReferenceCase {
        OWN,
        FOREIGN,
        MISSING,
        WRONG_TYPE
    }

    enum VaultReferenceCase {
        OWN,
        FOREIGN,
        MISSING,
        WRONG_PURPOSE
    }

    record Session(String token, UUID userId) {}

    record EndpointResult(int status, String error) {}

    @ParameterizedTest(name = "{0} isolates medicine references")
    @EnumSource(WriteEndpoint.class)
    void medicineReferenceMatrixDoesNotRevealOwnershipOrExistence(
            WriteEndpoint endpoint) throws Exception {
        Session owner = register();
        Session otherUser = register();
        Rec ownedMedicine = saveRecord(owner.userId(), "medicine", asNeededMedicine());
        Rec foreignMedicine = saveRecord(
                otherUser.userId(), "medicine", asNeededMedicine());
        Rec wrongType = saveRecord(owner.userId(), "medical_history", Map.of());
        UUID missing = UUID.randomUUID();

        Map<MedicineReferenceCase, UUID> references =
                new EnumMap<>(MedicineReferenceCase.class);
        references.put(MedicineReferenceCase.OWN, ownedMedicine.getId());
        references.put(MedicineReferenceCase.FOREIGN, foreignMedicine.getId());
        references.put(MedicineReferenceCase.MISSING, missing);
        references.put(MedicineReferenceCase.WRONG_TYPE, wrongType.getId());

        Map<MedicineReferenceCase, EndpointResult> outcomes =
                new EnumMap<>(MedicineReferenceCase.class);
        for (Map.Entry<MedicineReferenceCase, UUID> fixture : references.entrySet()) {
            UUID currentRecordId = endpoint == WriteEndpoint.UPDATE
                    ? saveRecord(
                            owner.userId(),
                            "medicine_log",
                            validMedicineLog(ownedMedicine.getId())).getId()
                    : null;
            outcomes.put(
                    fixture.getKey(),
                    write(
                            endpoint,
                            owner,
                            "medicine_log",
                            currentRecordId,
                            validMedicineLog(fixture.getValue())));
        }

        assertEquals(
                new EndpointResult(200, null),
                outcomes.get(MedicineReferenceCase.OWN));
        EndpointResult foreign = outcomes.get(MedicineReferenceCase.FOREIGN);
        assertEquals(new EndpointResult(400, UNKNOWN_MEDICINE), foreign);
        assertEquals(foreign, outcomes.get(MedicineReferenceCase.MISSING));
        assertEquals(foreign, outcomes.get(MedicineReferenceCase.WRONG_TYPE));
        assertFalse(foreign.error().contains(foreignMedicine.getId().toString()));
    }

    @ParameterizedTest(name = "{0} isolates vault file references")
    @EnumSource(WriteEndpoint.class)
    void vaultReferenceMatrixDoesNotRevealOwnershipOrMetadata(
            WriteEndpoint endpoint) throws Exception {
        Session owner = register();
        Session otherUser = register();
        Attachment ownedVault = saveAttachment(
                owner.userId(), "vault", "owned-document.pdf");
        Attachment removableVault = saveAttachment(
                owner.userId(), "vault", "removed-on-update.pdf");
        Attachment foreignVault = saveAttachment(
                otherUser.userId(), "vault", "foreign-secret.pdf");
        Attachment wrongPurpose = saveAttachment(
                owner.userId(), "note", "private-note.jpg");
        UUID missing = UUID.randomUUID();

        Map<VaultReferenceCase, UUID> references =
                new EnumMap<>(VaultReferenceCase.class);
        references.put(VaultReferenceCase.OWN, ownedVault.getId());
        references.put(VaultReferenceCase.FOREIGN, foreignVault.getId());
        references.put(VaultReferenceCase.MISSING, missing);
        references.put(VaultReferenceCase.WRONG_PURPOSE, wrongPurpose.getId());

        Map<VaultReferenceCase, EndpointResult> outcomes =
                new EnumMap<>(VaultReferenceCase.class);
        for (Map.Entry<VaultReferenceCase, UUID> fixture : references.entrySet()) {
            UUID currentRecordId = endpoint == WriteEndpoint.UPDATE
                    ? saveRecord(
                            owner.userId(),
                            "vault_item",
                            validVaultItem(ownedVault.getId(), removableVault.getId())).getId()
                    : null;
            outcomes.put(
                    fixture.getKey(),
                    write(
                            endpoint,
                            owner,
                            "vault_item",
                            currentRecordId,
                            validVaultItem(fixture.getValue())));
        }

        assertEquals(
                new EndpointResult(200, null),
                outcomes.get(VaultReferenceCase.OWN));
        EndpointResult foreign = outcomes.get(VaultReferenceCase.FOREIGN);
        assertEquals(new EndpointResult(400, UNKNOWN_VAULT_FILE), foreign);
        assertEquals(foreign, outcomes.get(VaultReferenceCase.MISSING));
        assertFalse(foreign.error().contains(foreignVault.getId().toString()));
        assertFalse(foreign.error().contains(foreignVault.getOriginalName()));

        EndpointResult purpose = outcomes.get(VaultReferenceCase.WRONG_PURPOSE);
        assertEquals(new EndpointResult(400, WRONG_VAULT_PURPOSE), purpose);
        assertFalse(purpose.error().contains(wrongPurpose.getId().toString()));
        assertFalse(purpose.error().contains(wrongPurpose.getOriginalName()));
        assertFalse(purpose.error().contains(wrongPurpose.getPurpose()));
    }

    @ParameterizedTest(name = "{0} reference writes require a JWT")
    @EnumSource(WriteEndpoint.class)
    void referenceWritesRequireAuthentication(WriteEndpoint endpoint) throws Exception {
        for (String type : List.of("medicine_log", "vault_item")) {
            Map<String, Object> data = "medicine_log".equals(type)
                    ? validMedicineLog(UUID.randomUUID())
                    : validVaultItem(UUID.randomUUID());
            MockHttpServletRequestBuilder request = request(
                    endpoint, type, UUID.randomUUID(), data);

            mvc.perform(request).andExpect(status().isUnauthorized());
        }
    }

    private EndpointResult write(
            WriteEndpoint endpoint,
            Session session,
            String type,
            UUID currentRecordId,
            Map<String, Object> data) throws Exception {
        MvcResult result = mvc.perform(authorize(
                        request(endpoint, type, currentRecordId, data), session))
                .andReturn();
        JsonNode response = read(result);
        String error = response.has("error") ? response.get("error").asText() : null;
        return new EndpointResult(result.getResponse().getStatus(), error);
    }

    private MockHttpServletRequestBuilder request(
            WriteEndpoint endpoint,
            String type,
            UUID currentRecordId,
            Map<String, Object> data) throws Exception {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("type", type);
        item.put("date", RECORD_DATE.toString());
        item.put("data", data);

        MockHttpServletRequestBuilder request = switch (endpoint) {
            case CREATE -> post("/api/records/" + type)
                    .content(body(recordInput(data)));
            case UPDATE -> put("/api/records/" + type + "/" + currentRecordId)
                    .content(body(recordInput(data)));
            case SYNC -> post("/api/records/sync")
                    .content(body(Map.of("items", List.of(item))));
        };
        return request.contentType(MediaType.APPLICATION_JSON);
    }

    private Map<String, Object> recordInput(Map<String, Object> data) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("date", RECORD_DATE.toString());
        input.put("data", data);
        return input;
    }

    private Session register() throws Exception {
        String email = "care-reference-" + UUID.randomUUID() + "@example.com";
        MvcResult result = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of(
                                "name", "Reference Test",
                                "email", email,
                                "password", "password123"))))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode response = read(result);
        return new Session(
                response.get("token").asText(),
                UUID.fromString(response.get("user").get("id").asText()));
    }

    private Rec saveRecord(UUID userId, String type, Map<String, Object> data) {
        Rec record = new Rec();
        record.setUserId(userId);
        record.setType(type);
        record.setRecordDate(RECORD_DATE);
        record.setData(data);
        return records.saveAndFlush(record);
    }

    private Attachment saveAttachment(
            UUID userId,
            String purpose,
            String originalName) {
        Attachment attachment = new Attachment();
        attachment.setUserId(userId);
        attachment.setPurpose(purpose);
        attachment.setContentType("application/pdf");
        attachment.setOriginalName(originalName);
        attachment.setSizeBytes(3);
        attachment.setSha256("a".repeat(64));
        attachment.setIv(new byte[12]);
        attachment.setData(new byte[] {1, 2, 3});
        return attachments.saveAndFlush(attachment);
    }

    private static Map<String, Object> asNeededMedicine() {
        return mutable(
                "name", "Reference medicine",
                "kind", "medicine",
                "scheduleMode", "as_needed",
                "status", "active");
    }

    private static Map<String, Object> validMedicineLog(UUID medicineId) {
        return mutable(
                "medicineId", medicineId.toString(),
                "status", "taken",
                "loggedAt", LOGGED_AT);
    }

    private static Map<String, Object> validVaultItem(UUID... fileIds) {
        return mutable(
                "title", "Reference document",
                "category", "report",
                "favorite", false,
                "archived", false,
                "fileIds", List.of(fileIds).stream().map(UUID::toString).toList());
    }

    private MockHttpServletRequestBuilder authorize(
            MockHttpServletRequestBuilder request,
            Session session) {
        return request.header("Authorization", "Bearer " + session.token());
    }

    private String body(Object value) throws Exception {
        return json.writeValueAsString(value);
    }

    private JsonNode read(MvcResult result) throws Exception {
        String content = result.getResponse().getContentAsString();
        return content.isBlank() ? json.createObjectNode() : json.readTree(content);
    }

    private static Map<String, Object> mutable(Object... entries) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }
}
