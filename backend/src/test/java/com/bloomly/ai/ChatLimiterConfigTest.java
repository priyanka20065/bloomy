package com.bloomly.ai;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** The chat limiter is its own bucket and defaults to 60 per user per hour. */
@SpringBootTest
@ActiveProfiles("h2")
class ChatLimiterConfigTest {
    @Autowired @Qualifier("chatLimiter") ScanRateLimiter chat;
    @Autowired @Qualifier("scanLimiter") ScanRateLimiter scan;
    @Autowired @Qualifier("transcribeLimiter") ScanRateLimiter transcribe;

    @Test
    void chatLimiterIsDistinctAndDefaultsToSixtyPerHour() {
        assertNotSame(chat, scan);
        assertNotSame(chat, transcribe);

        UUID user = UUID.randomUUID();
        for (int i = 0; i < 60; i++) assertTrue(chat.tryAcquire(user), "chat acquisition " + (i + 1));
        assertFalse(chat.tryAcquire(user), "61st chat must be refused");

        // Other buckets are untouched for the same user, and other users keep their own chat quota.
        assertTrue(scan.tryAcquire(user));
        assertTrue(transcribe.tryAcquire(user));
        assertTrue(chat.tryAcquire(UUID.randomUUID()));
    }
}
