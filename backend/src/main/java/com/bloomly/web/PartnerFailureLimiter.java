package com.bloomly.web;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** Counts failed invite-code attempts per user in a sliding one-hour window (in memory, one instance). */
@Component
public class PartnerFailureLimiter {
    private static final long WINDOW_MS = 3_600_000L;

    private final int limit;
    private final Map<UUID, Deque<Long>> failures = new ConcurrentHashMap<>();

    public PartnerFailureLimiter(@Value("${bloomly.partner.failed-accepts-per-hour:10}") int limit) {
        this.limit = limit;
    }

    /** True when the user already has {@code limit} failures inside the window. */
    public boolean blocked(UUID user) {
        Deque<Long> q = failures.get(user);
        if (q == null) return false;
        synchronized (q) {
            prune(q, System.currentTimeMillis());
            return q.size() >= limit;
        }
    }

    public void recordFailure(UUID user) {
        Deque<Long> q = failures.computeIfAbsent(user, k -> new ArrayDeque<>());
        synchronized (q) {
            long now = System.currentTimeMillis();
            prune(q, now);
            q.addLast(now);
        }
    }

    private static void prune(Deque<Long> q, long now) {
        while (!q.isEmpty() && now - q.peekFirst() >= WINDOW_MS) q.pollFirst();
    }
}
