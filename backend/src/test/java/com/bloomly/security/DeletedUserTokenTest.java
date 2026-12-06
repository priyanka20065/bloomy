// Feature: phase-10-polish-release, Property 15: A token for a missing user is never authenticated
package com.bloomly.security;

import com.bloomly.domain.UserRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Random;
import java.util.UUID;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Property 15: a validly signed JWT whose user id is absent from the repository authenticates nobody,
 * so protected endpoints answer 401, while a token for an existing user keeps working.
 *
 * <p>**Validates: Requirements 23.1, 23.3, 27.18**
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
class DeletedUserTokenTest {

    private static final List<String> PROTECTED = List.of("/api/me", "/api/records/water");

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JwtService jwt;
    @Autowired UserRepository users;

    record Session(String token, UUID userId) {}

    /** Ten random user ids from a fixed seed, so failures reproduce. */
    static Stream<UUID> absentUserIds() {
        Random random = new Random(0x10_15L);
        return Stream.generate(() -> new UUID(random.nextLong(), random.nextLong())).limit(10);
    }

    @ParameterizedTest(name = "signed token for absent user {0} gets 401")
    @MethodSource("absentUserIds")
    void signedTokenForAbsentUserIsUnauthorized(UUID absentId) throws Exception {
        assertFalse(users.existsById(absentId));
        String token = jwt.issue(absentId);
        assertEquals(Optional.of(absentId), jwt.verify(token),
                "the token must be validly signed so only the missing user causes the 401");

        assertUnauthorized(token);
    }

    @Test
    void tokenForUserDeletedThroughApiIsUnauthorizedWhileExistingUserIsUnaffected() throws Exception {
        Session doomed = register();
        Session survivor = register();
        assertOk(doomed.token());

        mvc.perform(get("/api/me").header("Authorization", "Bearer " + survivor.token()))
                .andExpect(status().isOk());
        mvc.perform(delete("/api/me").header("Authorization", "Bearer " + doomed.token()))
                .andExpect(status().isNoContent());

        assertFalse(users.existsById(doomed.userId()));
        assertUnauthorized(doomed.token());
        // A freshly signed token for the deleted id is rejected too, not just the one issued at registration.
        assertUnauthorized(jwt.issue(doomed.userId()));

        assertTrue(users.existsById(survivor.userId()));
        assertOk(survivor.token());
        assertOk(jwt.issue(survivor.userId()));
    }

    private void assertUnauthorized(String token) throws Exception {
        for (String path : PROTECTED) {
            MvcResult result = mvc.perform(get(path).header("Authorization", "Bearer " + token)).andReturn();
            assertEquals(401, result.getResponse().getStatus(), "GET " + path);
        }
    }

    private void assertOk(String token) throws Exception {
        for (String path : PROTECTED) {
            MvcResult result = mvc.perform(get(path).header("Authorization", "Bearer " + token)).andReturn();
            assertEquals(200, result.getResponse().getStatus(), "GET " + path);
        }
    }

    private Session register() throws Exception {
        MvcResult result = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "name", "Deleted Token Test",
                                "email", "deleted-token-" + UUID.randomUUID() + "@example.com",
                                "password", "password123"))))
                .andExpect(status().isCreated()).andReturn();
        JsonNode response = json.readTree(result.getResponse().getContentAsString());
        return new Session(response.get("token").asText(), UUID.fromString(response.at("/user/id").asText()));
    }
}
