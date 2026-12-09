package com.bloomly.files;

import java.util.Optional;

/**
 * The default store: bytes stay in the {@code attachment.data} column, exactly as before R2 existed.
 * Because the row itself is the storage, the object methods are never used and do nothing.
 */
public class DatabaseBlobStore implements FileBlobStore {
    @Override
    public boolean external() {
        return false;
    }

    @Override
    public void put(String key, byte[] bytes) {
        throw new UnsupportedOperationException("database storage keeps bytes in the attachment row");
    }

    @Override
    public Optional<byte[]> get(String key) {
        return Optional.empty();
    }

    @Override
    public void delete(String key) {
        // nothing to delete outside the row
    }
}
