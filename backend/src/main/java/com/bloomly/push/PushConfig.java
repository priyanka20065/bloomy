package com.bloomly.push;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

import java.net.http.HttpClient;
import java.time.Duration;

/** Enables the scheduler and provides the injectable HTTP client used to reach push services. */
@Configuration
@EnableScheduling
public class PushConfig {
    @Bean
    public HttpClient pushHttpClient() {
        // Redirects are not followed (default NEVER): a push service answers directly.
        return HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    }
}