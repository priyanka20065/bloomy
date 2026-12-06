package com.bloomly.security;

import com.bloomly.BloomlyApplication;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Phase 10 security hardening: the Referrer-Policy header on public, rejected, and authenticated
 * responses, and no generated security password at startup.
 * Validates Requirements 23.2, 25.3, 27.19.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
@ExtendWith(OutputCaptureExtension.class)
class SecurityHardeningTest {

    private static final String REFERRER_POLICY = "Referrer-Policy";
    private static final String NO_REFERRER = "no-referrer";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    @Test
    void publicHealthResponseSendsNoReferrer() throws Exception {
        mvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(header().string(REFERRER_POLICY, NO_REFERRER));
    }

    @Test
    void protectedUnauthorizedResponseSendsNoReferrer() throws Exception {
        mvc.perform(get("/api/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(REFERRER_POLICY, NO_REFERRER));
    }

    @Test
    void authenticatedResponseSendsNoReferrer() throws Exception {
        String body = mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "name", "Hardening Test",
                                "email", "hardening-" + UUID.randomUUID() + "@example.com",
                                "password", "password123"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        String token = json.readTree(body).get("token").asText();

        mvc.perform(get("/api/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(REFERRER_POLICY, NO_REFERRER));
    }

    /**
     * The shared test context may already be running before this method, so a fresh application
     * is started here while output is captured. Its own in-memory database keeps it apart from
     * the cached context. Settings are passed as command-line arguments because default
     * properties lose to application.yml ({@code server.port: ${PORT:8090}}).
     */
    @Test
    void startupLogsNoGeneratedSecurityPassword(CapturedOutput output) {
        try (ConfigurableApplicationContext ignored = new SpringApplicationBuilder(BloomlyApplication.class)
                .main(BloomlyApplication.class)
                .profiles("h2")
                .run("--server.port=0",
                        "--spring.datasource.url=jdbc:h2:mem:hardening-" + UUID.randomUUID()
                                + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1")) {
            String log = output.getAll();
            assertTrue(log.contains("Started BloomlyApplication"), "startup output was not captured");
            assertFalse(log.contains("Using generated security password"), "startup generated a password");
        }
    }
}
