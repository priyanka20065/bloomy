package com.bloomly.web;

import org.springframework.stereotype.Component;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Counts failed Partner password attempts (unlock, change, reset) per user: at most 5 failures in a
 * sliding 15 minutes (in memory, one instance). A success clears the user's count.
 */
@Component
public class PartnerLockLimiter {
    static final int LIMIT = 5;
    private static final long WINDOW_MS = 15 * 60_000L;

    private final Map<UUID, Deque<Long>> failures = new ConcurrentHashMap<>();

    public boolean blocked(UUID user) {
        Deque<Long> q = failures.get(user);
        if (q == null) return false;
        synchronized (q) {
            prune(q, System.currentTimeMillis());
            return q.size() >= LIMIT;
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

    public void clear(UUID user) {
        failures.remove(user);
    }

    private static void prune(Deque<Long> q, long now) {
        while (!q.isEmpty() && now - q.peekFirst() >= WINDOW_MS) q.pollFirst();
    }
}
