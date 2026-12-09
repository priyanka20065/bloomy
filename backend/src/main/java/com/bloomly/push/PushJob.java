package com.bloomly.push;

import com.bloomly.domain.PushOccurrence;
import com.bloomly.domain.PushOccurrenceRepository;
import com.bloomly.domain.PushSubscription;
import com.bloomly.domain.PushSubscriptionRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

/** Sends every due occurrence as a push and deletes it. Occurrences older than 30 minutes are dropped unsent. */
@Component
public class PushJob {
    static final Duration MAX_AGE = Duration.ofMinutes(30);
    private static final int BATCH = 200;
    private static final Logger log = LoggerFactory.getLogger(PushJob.class);

    private final PushOccurrenceRepository occurrences;
    private final PushSubscriptionRepository subscriptions;
    private final WebPushSender sender;
    private final boolean enabled;

    public PushJob(PushOccurrenceRepository occurrences, PushSubscriptionRepository subscriptions, WebPushSender sender,
                   @Value("${bloomly.push.job-enabled:true}") boolean enabled) {
        this.occurrences = occurrences;
        this.subscriptions = subscriptions;
        this.sender = sender;
        this.enabled = enabled;
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 60_000)
    public void run() {
        if (!enabled) return;
        try {
            runOnce(Instant.now());
        } catch (RuntimeException e) {
            log.warn("Push job failed: {}", e.getClass().getSimpleName());
        }
    }

    /** One pass; returns the number of pushes accepted by push services. */
    public int runOnce(Instant now) {
        int ok = 0;
        List<PushOccurrence> due = occurrences.findDue(now, PageRequest.of(0, BATCH));
        for (PushOccurrence o : due) {
            if (!o.getFireAt().isBefore(now.minus(MAX_AGE))) {
                List<PushSubscription> targets = o.getSubscriptionId() == null
                        ? subscriptions.findByUserId(o.getUserId())
                        : subscriptions.findById(o.getSubscriptionId())
                                .filter(s -> s.getUserId().equals(o.getUserId())).stream().toList();
                for (PushSubscription s : targets) {
                    int status = sender.send(s, o.getType(), o.getRoute(), o.getTag());
                    if (status >= 200 && status < 300) {
                        ok++;
                        s.setLastSuccessAt(now);
                        subscriptions.save(s);
                    } else if (status == 404 || status == 410) {
                        occurrences.deleteAllBySubscription(s.getId());
                        subscriptions.deleteById(s.getId());
                    }
                }
            }
            occurrences.deleteById(o.getId());
        }
        return ok;
    }
}