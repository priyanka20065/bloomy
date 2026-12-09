package com.bloomly.domain;

import jakarta.persistence.*;
import java.time.Instant;

/** Server-wide secret material shared by every instance (single row per name, e.g. "vapid"). Never logged. */
@Entity
@Table(name = "app_secret")
public class AppSecret {
    @Id
    @Column(length = 40)
    private String name;
    @Column(nullable = false, length = 400)
    private String publicValue;
    @Column(nullable = false, length = 400)
    private String privateValue;
    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    protected AppSecret() {}

    public AppSecret(String name, String publicValue, String privateValue) {
        this.name = name;
        this.publicValue = publicValue;
        this.privateValue = privateValue;
    }

    public String getName() { return name; }
    public String getPublicValue() { return publicValue; }
    public String getPrivateValue() { return privateValue; }
    public Instant getCreatedAt() { return createdAt; }
}