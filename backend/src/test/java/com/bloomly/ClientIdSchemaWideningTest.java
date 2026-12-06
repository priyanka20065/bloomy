package com.bloomly;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.util.FileSystemUtils;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.*;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Disposable upgrade smoke check (task 19.8): a file-based H2 database is created with the
 * pre-Phase-8 record schema (client_id varchar(64)) plus one legacy row, then the app starts on
 * it with the normal ddl-auto=update. The temp directory is deleted afterwards.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("h2")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class ClientIdSchemaWideningTest {

    private static final String LEGACY_EMAIL = "legacy-widen@example.com";
    private static final String LEGACY_CLIENT_ID = "legacy-water-2025-03-01";
    private static Path dir;
    private static String url;
    static int oldWidth;

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    @DynamicPropertySource
    static void legacyDatabase(DynamicPropertyRegistry registry) throws Exception {
        dir = Files.createTempDirectory("bloomly-widen-");
        url = "jdbc:h2:file:" + dir.toAbsolutePath().toString().replace('\\', '/') + "/widen;MODE=PostgreSQL";
        UUID userId = UUID.randomUUID();
        try (Connection c = DriverManager.getConnection(url, "sa", ""); Statement st = c.createStatement()) {
            st.execute("create table app_user (created_at timestamp(6) with time zone not null, id uuid not null, "
                    + "email varchar(255) not null, name varchar(255) not null, password_hash varchar(255) not null, "
                    + "profile json, primary key (id))");
            st.execute("create table record (record_date date, created_at timestamp(6) with time zone not null, "
                    + "updated_at timestamp(6) with time zone not null, id uuid not null, user_id uuid not null, "
                    + "type varchar(40) not null, client_id varchar(64), data json, primary key (id))");
            try (PreparedStatement u = c.prepareStatement("insert into app_user (id, email, name, password_hash, profile, "
                    + "created_at) values (?, ?, 'Legacy', ?, JSON '{}', current_timestamp)")) {
                u.setObject(1, userId);
                u.setString(2, LEGACY_EMAIL);
                u.setString(3, new BCryptPasswordEncoder().encode("password123"));
                u.executeUpdate();
            }
            try (PreparedStatement r = c.prepareStatement("insert into record (id, user_id, type, client_id, record_date, "
                    + "data, created_at, updated_at) values (?, ?, 'client_id_probe', ?, DATE '2025-03-01', "
                    + "JSON '{\"source\":\"legacy\"}', current_timestamp, current_timestamp)")) {
                r.setObject(1, UUID.randomUUID());
                r.setObject(2, userId);
                r.setString(3, LEGACY_CLIENT_ID);
                r.executeUpdate();
            }
            oldWidth = width(c);
        }
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "update");
    }

    private static int width(Connection c) throws SQLException {
        try (ResultSet rs = c.createStatement().executeQuery("select character_maximum_length from "
                + "information_schema.columns where table_name = 'RECORD' and column_name = 'CLIENT_ID'")) {
            assertTrue(rs.next());
            return rs.getInt(1);
        }
    }

    @AfterAll
    static void removeDisposableDatabase() throws Exception {
        try (Connection c = DriverManager.getConnection(url, "sa", ""); Statement st = c.createStatement()) {
            st.execute("SHUTDOWN");
        } catch (SQLException ignored) {
            // already closed
        }
        FileSystemUtils.deleteRecursively(dir);
        assertFalse(Files.exists(dir), "disposable H2 directory removed");
    }

    private String login() throws Exception {
        String body = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", LEGACY_EMAIL, "password", "password123"))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("token").asText();
    }

    private JsonNode send(MockHttpServletRequestBuilder b, String token, Object body, int expected) throws Exception {
        var r = mvc.perform(b.header("Authorization", "Bearer " + token).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body))).andReturn().getResponse();
        assertEquals(expected, r.getStatus(), r.getContentAsString());
        return json.readTree(r.getContentAsString());
    }

    private static Map<String, Object> rec(String type, String clientId, Map<String, Object> data) {
        Map<String, Object> m = new HashMap<>();
        if (type != null) m.put("type", type);
        m.put("clientId", clientId);
        m.put("date", "2025-04-01");
        m.put("data", data);
        return m;
    }

    @Test
    void upgradedSchemaAcceptsNinetySixRejectsNinetySevenAndKeepsLegacyRows() throws Exception {
        assertEquals(64, oldWidth, "pre-Phase-8 schema starts narrow");
        String token = login();

        // (c) legacy short-id row survives the upgrade, is readable, and re-posting it is idempotent
        JsonNode list = send(get("/api/records/client_id_probe"), token, Map.of(), 200);
        assertEquals(1, list.size());
        assertEquals(LEGACY_CLIENT_ID, list.get(0).get("clientId").asText());
        assertEquals("legacy", list.get(0).get("data").get("source").asText());
        JsonNode again = send(post("/api/records/client_id_probe"), token,
                rec(null, LEGACY_CLIENT_ID, Map.of("source", "retry")), 200);
        assertEquals(list.get(0).get("id"), again.get("id"));
        assertEquals("legacy", again.get("data").get("source").asText());

        // (a) the column accepts 96 characters on create and sync, and retries return the same record
        String created = "c".repeat(96);
        JsonNode first = send(post("/api/records/client_id_probe"), token, rec(null, created, Map.of("n", 1)), 200);
        assertEquals(created, first.get("clientId").asText());
        JsonNode retry = send(post("/api/records/client_id_probe"), token, rec(null, created, Map.of("n", 2)), 200);
        assertEquals(first.get("id"), retry.get("id"));
        String synced = "s".repeat(96);
        JsonNode sync = send(post("/api/records/sync"), token,
                Map.of("items", List.of(rec("client_id_probe", synced, Map.of()), rec("client_id_probe", created, Map.of()))), 200);
        assertEquals(synced, sync.get("records").get(0).get("clientId").asText());
        assertEquals(first.get("id"), sync.get("records").get(1).get("id"));
        assertEquals(96, jdbc.queryForObject("select max(length(client_id)) from record", Integer.class));
        assertEquals(96, jdbc.queryForObject("select character_maximum_length from information_schema.columns "
                + "where table_name = 'RECORD' and column_name = 'CLIENT_ID'", Integer.class));

        // (b) 97 characters is rejected by the API contract, naming the field
        String tooLong = "x".repeat(97);
        assertTrue(send(post("/api/records/client_id_probe"), token, rec(null, tooLong, Map.of()), 400)
                .get("error").asText().contains("clientId"));
        assertTrue(send(post("/api/records/sync"), token, Map.of("items", List.of(rec("client_id_probe", tooLong, Map.of()))), 400)
                .get("error").asText().contains("items[0].clientId"));
        assertEquals(3, send(get("/api/records/client_id_probe"), token, Map.of(), 200).size(), "no duplicates");
    }
}
