package com.bloomly.ai;


import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** Sliding one-hour (beans scanLimiter, transcribeLimiter and chatLimiter are declared in AiConfig) window per user, in memory (resets on restart; one instance only). */
public class ScanRateLimiter {
    private final int limit;
    private final long windowMs;
    private final Map<UUID, Deque<Long>> hits = new ConcurrentHashMap<>();

    public ScanRateLimiter(int limit) {
        this(limit, 3_600_000L);
    }

    ScanRateLimiter(int limit, long windowMs) {
        this.limit = limit;
        this.windowMs = windowMs;
    }

    /** @return true when the scan is allowed (and counted). */
    public boolean tryAcquire(UUID user) { return tryAcquire(user, System.currentTimeMillis()); }

    boolean tryAcquire(UUID user, long now) {
        Deque<Long> q = hits.computeIfAbsent(user, k -> new ArrayDeque<>());
        synchronized (q) {
            while (!q.isEmpty() && now - q.peekFirst() >= windowMs) q.pollFirst();
            if (q.size() >= limit) return false;
            q.addLast(now);
            return true;
        }
    }
}
