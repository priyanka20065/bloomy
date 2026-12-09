package com.bloomly.files;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * One-time, idempotent schema fix for the live PostgreSQL database. {@code ddl-auto: update} adds the new
 * {@code storage_key} column but never drops NOT NULL from an existing column, and the original {@code attachment.data}
 * column was created NOT NULL. R2 rows have no data, so on PostgreSQL this runs
 * {@code ALTER TABLE attachment ALTER COLUMN data DROP NOT NULL} (a no-op when already nullable).
 * It runs after Hibernate has updated the schema and before the web server starts taking requests.
 * Other databases (H2 in tests creates the column nullable from the entity) are left alone. Failures are logged and ignored.
 */
@Component
public class StorageSchemaMigration implements SmartInitializingSingleton {
    static final String STATEMENT = "ALTER TABLE attachment ALTER COLUMN data DROP NOT NULL";
    private static final Logger log = LoggerFactory.getLogger(StorageSchemaMigration.class);

    private final JdbcTemplate jdbc;

    public StorageSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void afterSingletonsInstantiated() {
        String product;
        try {
            product = jdbc.execute((ConnectionCallback<String>) c -> c.getMetaData().getDatabaseProductName());
        } catch (DataAccessException e) {
            log.warn("Could not detect the database product: {}", e.getClass().getSimpleName());
            return;
        }
        run(product);
    }

    /** @return true when the statement ran successfully. */
    boolean run(String databaseProduct) {
        if (!"PostgreSQL".equalsIgnoreCase(databaseProduct)) return false;
        try {
            jdbc.execute(STATEMENT);
            return true;
        } catch (DataAccessException e) {
            log.warn("Could not make attachment.data nullable (ignored): {}", e.getClass().getSimpleName());
            return false;
        }
    }
}
