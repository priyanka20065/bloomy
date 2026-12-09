package com.bloomly.files;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** The one-time "drop NOT NULL on attachment.data" fix, run against a throwaway in-memory H2 (PostgreSQL mode). */
class StorageSchemaMigrationTest {
    @Test
    void dropsNotNullOnPostgresOnlyAndIsRepeatable() {
        var ds = new SingleConnectionDataSource("jdbc:h2:mem:schema-" + UUID.randomUUID() + ";MODE=PostgreSQL", "sa", "", true);
        try {
            JdbcTemplate jdbc = new JdbcTemplate(ds);
            jdbc.execute("create table attachment (id uuid primary key, data bytea not null)");
            StorageSchemaMigration m = new StorageSchemaMigration(jdbc);

            assertFalse(m.run("H2"));
            assertThrows(Exception.class, () -> jdbc.update("insert into attachment (id, data) values (random_uuid(), null)"));

            assertTrue(m.run("PostgreSQL"));
            assertEquals(1, jdbc.update("insert into attachment (id, data) values (random_uuid(), null)"));
            assertTrue(m.run("PostgreSQL")); // already nullable: harmless
        } finally {
            ds.destroy();
        }
    }

    @Test
    void errorsAreIgnored() {
        var ds = new SingleConnectionDataSource("jdbc:h2:mem:schema-" + UUID.randomUUID() + ";MODE=PostgreSQL", "sa", "", true);
        try {
            assertFalse(new StorageSchemaMigration(new JdbcTemplate(ds)).run("PostgreSQL")); // no such table
        } finally {
            ds.destroy();
        }
    }
}
