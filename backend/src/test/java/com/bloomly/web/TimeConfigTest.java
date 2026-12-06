package com.bloomly.web;

import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

class TimeConfigTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-01-01T00:30:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);

    @Test
    void absentOffsetUsesUtcLocalDay() {
        assertEquals(LocalDate.of(2026, 1, 1), TimeConfig.requestLocalDay(FIXED_CLOCK, null));
    }

    @Test
    void offsetSignsAndInclusiveExtremesDeriveTheRequestLocalDay() {
        assertEquals(LocalDate.of(2025, 12, 31), TimeConfig.requestLocalDay(FIXED_INSTANT, -60));
        assertEquals(LocalDate.of(2025, 12, 31), TimeConfig.requestLocalDay(FIXED_INSTANT, -840));
        assertEquals(LocalDate.of(2026, 1, 1), TimeConfig.requestLocalDay(FIXED_INSTANT, 840));
    }

    @Test
    void offsetsOutsideFourteenHoursAreRejected() {
        assertThrows(IllegalArgumentException.class, () -> TimeConfig.requestLocalDay(FIXED_CLOCK, -841));
        assertThrows(IllegalArgumentException.class, () -> TimeConfig.requestLocalDay(FIXED_CLOCK, 841));
    }

    @Test
    void productionClockIsUtc() {
        try (var context = new AnnotationConfigApplicationContext(TimeConfig.class)) {
            assertEquals(ZoneOffset.UTC, context.getBean(Clock.class).getZone());
        }
    }

    @Test
    void primaryFixedClockCanReplaceTheProductionClockForTests() {
        try (var context = new AnnotationConfigApplicationContext(TimeConfig.class, FixedClockConfig.class)) {
            assertSame(FIXED_CLOCK, context.getBean(Clock.class));
        }
    }

    @Configuration(proxyBeanMethods = false)
    static class FixedClockConfig {
        @Bean
        @Primary
        Clock fixedClock() {
            return FIXED_CLOCK;
        }
    }
}
