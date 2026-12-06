package com.bloomly.web;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Objects;

@Configuration(proxyBeanMethods = false)
class TimeConfig {

    static final int MIN_UTC_OFFSET_MINUTES = -14 * 60;
    static final int MAX_UTC_OFFSET_MINUTES = 14 * 60;

    @Bean
    Clock bloomlyClock() {
        return Clock.systemUTC();
    }

    static LocalDate requestLocalDay(Clock clock, Integer utcOffsetMinutes) {
        Objects.requireNonNull(clock, "clock");
        return requestLocalDay(clock.instant(), utcOffsetMinutes);
    }

    static LocalDate requestLocalDay(Instant instant, Integer utcOffsetMinutes) {
        Objects.requireNonNull(instant, "instant");
        int minutes = validatedOffsetMinutes(utcOffsetMinutes);
        ZoneOffset offset = ZoneOffset.ofTotalSeconds(minutes * 60);
        return LocalDate.ofInstant(instant, offset);
    }

    static int validatedOffsetMinutes(Integer utcOffsetMinutes) {
        int minutes = utcOffsetMinutes == null ? 0 : utcOffsetMinutes;
        if (minutes < MIN_UTC_OFFSET_MINUTES || minutes > MAX_UTC_OFFSET_MINUTES) {
            throw new IllegalArgumentException("UTC offset minutes must be from -840 through 840");
        }
        return minutes;
    }
}
