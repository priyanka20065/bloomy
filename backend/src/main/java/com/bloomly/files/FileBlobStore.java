package com.bloomly.files;

import java.io.IOException;
import java.util.Optional;

/**
 * Where the (already encrypted) bytes of an attachment live. Implementations only ever see ciphertext.
 * {@link DatabaseBlobStore} means "keep the bytes in the attachment row"; {@link R2BlobStore} keeps them in
 * Cloudflare R2 under a key such as {@code files/<userId>/<attachmentId>}.
 */
public interface FileBlobStore {
    /** True when bytes live outside the database (rows then carry a storage key and no data). */
    boolean external();

    void put(String key, byte[] bytes) throws IOException;

    /** @return the bytes, or empty when the object does not exist. */
    Optional<byte[]> get(String key) throws IOException;

    /** Deleting a missing object is not an error. */
    void delete(String key) throws IOException;
}
