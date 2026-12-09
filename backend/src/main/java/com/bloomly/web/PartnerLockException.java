package com.bloomly.web;

import org.springframework.http.HttpStatus;

/** A Partner lock failure. The response body is {@code {"error": message, "code": code}}. */
public class PartnerLockException extends RuntimeException {
    private final HttpStatus status;
    private final String code;

    public PartnerLockException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public HttpStatus status() { return status; }
    public String code() { return code; }
}
