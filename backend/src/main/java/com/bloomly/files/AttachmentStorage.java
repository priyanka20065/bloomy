package com.bloomly.files;

import com.bloomly.ai.AiException;
import com.bloomly.domain.Attachment;
import com.bloomly.domain.AttachmentRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

/**
 * Single place that reads, writes and deletes the bytes of attachments, in the database or in object storage.
 * Rows with a {@code storageKey} keep their bytes in the {@link FileBlobStore}; other rows keep them in {@code data}.
 * Object deletes are best effort and run after the surrounding database transaction commits.
 */
@Service
public class AttachmentStorage {
    private static final Logger log = LoggerFactory.getLogger(AttachmentStorage.class);

    private final AttachmentRepository repo;
    private final FileBlobStore store;

    public AttachmentStorage(AttachmentRepository repo, FileBlobStore store) {
        this.repo = repo;
        this.store = store;
    }

    public boolean external() {
        return store.external();
    }

    public static String keyFor(UUID userId, UUID attachmentId) {
        return "files/" + userId + "/" + attachmentId;
    }

    /** Puts ciphertext into object storage (and sets storageKey, no data) or into the row. 503 when the put fails. */
    public void store(Attachment a, byte[] ciphertext) {
        if (!store.external()) {
            a.setData(ciphertext);
            a.setStorageKey(null);
            return;
        }
        String key = keyFor(a.getUserId(), a.getId());
        try {
            store.put(key, ciphertext);
        } catch (IOException | RuntimeException e) {
            log.warn("File storage put failed: {}", safe(e));
            throw unavailable();
        }
        a.setStorageKey(key);
        a.setData(null);
    }

    /** Best effort removal of an object stored by {@link #store} when saving the row then failed. */
    public void discard(Attachment a) {
        if (a.getStorageKey() != null) deleteObjects(List.of(a.getStorageKey()));
    }

    /** Ciphertext of an attachment. 404 when the object is gone, 503 when storage cannot be reached. */
    public byte[] read(Attachment a) {
        String key = a.getStorageKey();
        if (key == null) {
            if (a.getData() == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "File not found");
            return a.getData();
        }
        if (!store.external()) throw unavailable();
        try {
            return store.get(key).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "File not found"));
        } catch (IOException | RuntimeException e) {
            if (e instanceof ResponseStatusException r) throw r;
            log.warn("File storage get failed: {}", safe(e));
            throw unavailable();
        }
    }

    public int deleteOwned(UUID id, UUID userId) {
        String key = store.external() ? repo.findStorageKey(id, userId).orElse(null) : null;
        int n = repo.deleteOwned(id, userId);
        if (n > 0 && key != null) deleteObjectsAfterCommit(List.of(key));
        return n;
    }

    public void deleteAllOfLinkMessages(UUID linkId) {
        List<String> keys = store.external() ? repo.findStorageKeysOfLinkMessages(linkId) : List.of();
        repo.deleteAllOfLinkMessages(linkId);
        deleteObjectsAfterCommit(keys);
    }

    public void deleteAllByUser(UUID userId) {
        List<String> keys = store.external() ? repo.findStorageKeysByUser(userId) : List.of();
        repo.deleteAllByUser(userId);
        deleteObjectsAfterCommit(keys);
    }

    /** Runs the deletes once the current transaction commits (nothing when it rolls back); at once without a transaction. */
    void deleteObjectsAfterCommit(List<String> keys) {
        if (keys.isEmpty()) return;
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    deleteObjects(keys);
                }
            });
        } else {
            deleteObjects(keys);
        }
    }

    void deleteObjects(List<String> keys) {
        for (String key : keys) {
            try {
                store.delete(key);
            } catch (IOException | RuntimeException e) {
                log.warn("File storage delete failed: {}", safe(e));
            }
        }
    }

    /** Exception class and, for storage errors, the message that holds only host and status. */
    static String safe(Exception e) {
        return e instanceof BlobStoreException ? e.getMessage() : e.getClass().getSimpleName();
    }

    private static AiException unavailable() {
        return new AiException(HttpStatus.SERVICE_UNAVAILABLE, "storage_unavailable", "File storage is temporarily unavailable. Please try again.");
    }
}
