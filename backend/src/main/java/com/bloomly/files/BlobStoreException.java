package com.bloomly.files;

import java.io.IOException;

/** Object storage call failed. The message names only the operation, host and HTTP status (never keys or bytes). */
public class BlobStoreException extends IOException {
    public BlobStoreException(String message) {
        super(message);
    }
}
