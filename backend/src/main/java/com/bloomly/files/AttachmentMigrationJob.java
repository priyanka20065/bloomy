package com.bloomly.files;

import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Moves attachments that still keep their ciphertext in the database to object storage, 20 rows per pass.
 * Each row: put the object, then set storageKey and clear data in one transaction. A row that fails is skipped
 * and retried on the next pass. Only runs when object storage is enabled and {@code bloomly.files.migrate} is true.
 */
@Component
public class AttachmentMigrationJob {
    static final int BATCH = 20;
    private static final Logger log = LoggerFactory.getLogger(AttachmentMigrationJob.class);

    private final AttachmentRepository repo;
    private final FileBlobStore store;
    private final TransactionTemplate tx;
    private final boolean enabled;

    public AttachmentMigrationJob(AttachmentRepository repo, FileBlobStore store, PlatformTransactionManager txManager,
                                  @Value("${bloomly.files.migrate:true}") boolean enabled) {
        this.repo = repo;
        this.store = store;
        this.tx = new TransactionTemplate(txManager);
        this.enabled = enabled;
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 120_000)
    public void run() {
        if (!enabled || !store.external()) return;
        try {
            int moved = runOnce();
            if (moved > 0) log.info("Moved {} attachment(s) to object storage", moved);
        } catch (RuntimeException e) {
            log.warn("Attachment migration pass failed: {}", e.getClass().getSimpleName());
        }
    }

    /** One pass; returns how many rows were moved. Safe to call repeatedly. */
    public int runOnce() {
        if (!store.external()) return 0;
        int moved = 0;
        List<UUID> ids = repo.findUnmigratedIds(PageRequest.of(0, BATCH));
        for (UUID id : ids) {
            AtomicReference<String> putKey = new AtomicReference<>();
            try {
                if (Boolean.TRUE.equals(tx.execute(status -> migrate(id, putKey)))) moved++;
            } catch (RuntimeException e) {
                log.warn("Attachment migration skipped a row: {}", e instanceof MigrationFailure ? e.getMessage() : e.getClass().getSimpleName());
                // The object may exist without a committed row update (for example the row was deleted meanwhile).
                if (putKey.get() != null && !(e instanceof MigrationFailure)) {
                    try {
                        store.delete(putKey.get());
                    } catch (IOException | RuntimeException ignored) {
                        // best effort
                    }
                }
            }
        }
        return moved;
    }

    private boolean migrate(UUID id, AtomicReference<String> putKey) {
        Attachment a = repo.findById(id).orElse(null);
        if (a == null || a.getStorageKey() != null || a.getData() == null) return false;
        String key = AttachmentStorage.keyFor(a.getUserId(), a.getId());
        try {
            store.put(key, a.getData());
        } catch (IOException e) {
            throw new MigrationFailure(e);
        }
        putKey.set(key);
        a.setStorageKey(key);
        a.setData(null);
        repo.saveAndFlush(a);
        return true;
    }

    /** Wraps the checked storage error so it leaves the transaction callback (and rolls it back). */
    private static final class MigrationFailure extends RuntimeException {
        MigrationFailure(IOException cause) {
            super(cause.getMessage());
        }
    }
}
