package com.bloomly.domain;

import jakarta.persistence.*;

import java.util.UUID;

/** What one user (the owner) lets the partner see. Mood is on by default, everything else off. */
@Entity
@Table(name = "partner_share", indexes = @Index(name = "idx_partner_share_link", columnList = "linkId"))
public class PartnerShare {
    @Id
    private UUID ownerId;
    @Column(nullable = false)
    private UUID linkId;
    @Column(name = "share_mood", nullable = false)
    private boolean mood = true;
    @Column(name = "share_mood_notes", nullable = false)
    private boolean moodNotes;
    @Column(name = "share_cycle", nullable = false)
    private boolean cycle;
    @Column(name = "share_water", nullable = false)
    private boolean water;
    @Column(name = "share_steps", nullable = false)
    private boolean steps;
    @Column(name = "share_tasks", nullable = false)
    private boolean tasks;
    /** Nullable so existing rows stay valid under ddl-auto update; null means blush. */
    @Column(length = 20)
    private String theme;

    public static final java.util.Set<String> THEMES = java.util.Set.of(
            "blush", "bunny", "hearts", "flowers", "stars", "clouds", "strawberry", "mint");
    public String getTheme() { return theme == null ? "blush" : theme; }
    public void setTheme(String theme) { this.theme = theme; }

    public PartnerShare() {}

    public PartnerShare(UUID ownerId, UUID linkId) {
        this.ownerId = ownerId;
        this.linkId = linkId;
    }

    public UUID getOwnerId() { return ownerId; }
    public UUID getLinkId() { return linkId; }
    public boolean isMood() { return mood; }
    public void setMood(boolean mood) { this.mood = mood; }
    public boolean isMoodNotes() { return moodNotes; }
    public void setMoodNotes(boolean moodNotes) { this.moodNotes = moodNotes; }
    public boolean isCycle() { return cycle; }
    public void setCycle(boolean cycle) { this.cycle = cycle; }
    public boolean isWater() { return water; }
    public void setWater(boolean water) { this.water = water; }
    public boolean isSteps() { return steps; }
    public void setSteps(boolean steps) { this.steps = steps; }
    public boolean isTasks() { return tasks; }
    public void setTasks(boolean tasks) { this.tasks = tasks; }
}
