package com.bloomly.web;

// Feature: phase-9-assistant-planner, Property 12: Backend Phase 9 validation is consistent across entry points

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static java.util.stream.Collectors.groupingBy;
import static java.util.stream.Collectors.toSet;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Generated boundary fixtures (fixed-seed {@link Random}, no Java property-testing library) for {@code conversation},
 * {@code memory} and {@code planner_note}. Every fixture runs through {@link CompanionRules#check} and through
 * {@link RecordRules#check}, the single dispatcher used by create, update and sync. Valid fixtures pass both with the
 * same trimmed output; each invalid fixture (one rule broken on an otherwise valid payload) fails both with the same
 * 400 reason naming the expected field. HTTP parity across POST, PUT and /sync lives in {@code CompanionRecordApiTest}.
 *
 * **Validates: Requirements 3.9, 9.5, 12.4, 18.11**
 */
class CompanionRulesTest {
    private static final long SEED = 20260309L;
    private static final int VALID_PER_TYPE = 40, ROUNDS_PER_MUTATION = 4;
    private static final LocalDate MONDAY = LocalDate.parse("2026-03-09"), YEAR_END_MONDAY = LocalDate.parse("2025-12-29");
    private static final List<String> CATEGORIES = List.of("preference", "routine", "reminder", "fact", "other");
    private static final List<String> FLAGS = List.of("pinned", "archived", "useAsContext");
    private static final String ALPHA = "abcdefghijklmnopqrstuvwxyz", MIDDLE = ALPHA + "  \n.,é";
    private static final String[] PADS = {"", " ", "  ", "\n", "\t "};

    /** A fixture under construction: envelope date, raw data and the expected normalized data. */
    private static final class Case {
        LocalDate date;
        final Map<String, Object> data = new LinkedHashMap<>(), expected = new LinkedHashMap<>();
    }

    private record Mutation(String label, String field, BiConsumer<Case, Random> apply) {}

    /** {@code field == null} means the payload is valid and must normalize to {@code expected}. */
    record Fixture(String label, String type, LocalDate date, Map<String, Object> data, Map<String, Object> expected, String field) {
        @Override public String toString() { return type + " " + label + (field == null ? " -> accepted" : " -> 400 naming " + field); }
    }

    private static final List<Fixture> FIXTURES = generate();

    static Stream<Fixture> fixtures() { return FIXTURES.stream(); }

    @ParameterizedTest(name = "[{index}] {0}")
    @MethodSource("fixtures")
    void directAndDispatchedValidationAgree(Fixture fx) {
        Map<String, Object> direct = deepCopy(fx.data()), dispatched = deepCopy(fx.data());
        ResponseStatusException a = outcome(() -> CompanionRules.check(fx.type(), fx.date(), direct));
        ResponseStatusException b = outcome(() -> RecordRules.check(fx.type(), fx.date(), dispatched));
        if (fx.field() == null) {
            assertNull(a, () -> "CompanionRules rejected a valid fixture: " + a.getReason());
            assertNull(b, () -> "RecordRules rejected a valid fixture: " + b.getReason());
            assertEquals(fx.expected(), direct);
            assertEquals(fx.expected(), dispatched);
            return;
        }
        assertNotNull(a, "CompanionRules accepted an invalid fixture");
        assertNotNull(b, "RecordRules accepted an invalid fixture");
        assertEquals(HttpStatus.BAD_REQUEST, a.getStatusCode());
        assertEquals(HttpStatus.BAD_REQUEST, b.getStatusCode());
        assertEquals(a.getReason(), b.getReason());
        Pattern named = Pattern.compile("\\b" + Pattern.quote(fx.field()) + "\\b");
        assertTrue(a.getReason() != null && named.matcher(a.getReason()).find(), () -> "expected '" + fx.field() + "' in: " + a.getReason());
    }

    @Test
    void everyTypeHasAtLeast100FixturesWithValidAndInvalidCases() {
        Map<String, List<Fixture>> byType = FIXTURES.stream().collect(groupingBy(Fixture::type));
        assertEquals(Set.of("conversation", "memory", "planner_note"), byType.keySet());
        byType.forEach((type, list) -> {
            assertTrue(list.size() >= 100, () -> type + " has only " + list.size() + " fixtures");
            assertEquals(VALID_PER_TYPE, list.stream().filter(f -> f.field() == null).count(), type);
        });
    }

    @Test
    void validFixturesReachEveryCountAndLengthBoundary() {
        reaches("conversation", f -> Stream.of(list(f.expected(), "messages").size()), 1, 40);
        reaches("conversation", f -> list(f.expected(), "messages").stream().map(m -> ((String) m.get("text")).length()), 1, 4000);
        reaches("conversation", f -> lengthOf(f.expected().get("title")), 1, 120);
        reaches("memory", f -> lengthOf(f.expected().get("text")), 1, 1000);
        reaches("memory", f -> f.expected().get("tags") instanceof List<?> t ? Stream.of(t.size()) : Stream.<Integer>empty(), 0, 12);
        reaches("memory", f -> f.expected().get("tags") instanceof List<?> t ? t.stream().flatMap(CompanionRulesTest::lengthOf) : Stream.<Integer>empty(), 1, 30);
        reaches("planner_note", f -> lengthOf(f.expected().get("focus")), 0, 500);
        reaches("planner_note", f -> f.expected().get("blocks") instanceof List<?> b ? Stream.of(b.size()) : Stream.<Integer>empty(), 0, 30);
        reaches("planner_note", f -> blocks(f.expected()).flatMap(b -> lengthOf(b.get("text"))), 1, 200);
        reaches("planner_note", f -> blocks(f.expected()).map(b -> (int) ChronoUnit.DAYS.between(f.date(), LocalDate.parse((String) b.get("date")))), 0, 6);
        assertTrue(FIXTURES.stream().anyMatch(f -> f.field() == null && YEAR_END_MONDAY.equals(f.date())), "no valid week crossing a year end");
    }

    // ---------------------------------------------------------------- generation

    private static List<Fixture> generate() {
        Random r = new Random(SEED);
        List<Fixture> out = new ArrayList<>();
        add(out, r, "conversation", CompanionRulesTest::conversation, conversationMutations());
        add(out, r, "memory", CompanionRulesTest::memory, memoryMutations());
        add(out, r, "planner_note", CompanionRulesTest::planner, plannerMutations());
        return List.copyOf(out);
    }

    private static void add(List<Fixture> out, Random r, String type, Function<Random, Case> valid, List<Mutation> mutations) {
        for (int i = 0; i < VALID_PER_TYPE; i++) {
            Case c = valid.apply(r);
            out.add(new Fixture("valid #" + i, type, c.date, c.data, c.expected, null));
        }
        for (int round = 0; round < ROUNDS_PER_MUTATION; round++) {
            for (Mutation m : mutations) {
                Case c = valid.apply(r);
                m.apply().accept(c, r);
                out.add(new Fixture(m.label() + " #" + round, type, c.date, c.data, null, m.field()));
            }
        }
    }

    private static Case conversation(Random r) {
        Case c = new Case();
        int n = pick(r, 1, 2, 39, 40, 1 + r.nextInt(40));
        List<Object> raw = new ArrayList<>(), exp = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String role = r.nextBoolean() ? "user" : "assistant", text = core(r, pick(r, 1, 4000, 1 + r.nextInt(200)));
            String mid = new UUID(r.nextLong(), i).toString(), at = Instant.ofEpochSecond(1_700_000_000L + r.nextInt(90_000_000)).toString();
            raw.add(message(role, pad(r, text), mid, at));
            exp.add(message(role, text, mid, at));
        }
        c.data.put("messages", raw);
        c.expected.put("messages", exp);
        if (r.nextInt(4) > 0) trimmed(c, r, "title", core(r, pick(r, 1, 120, 1 + r.nextInt(120))));
        same(c, "archived", r.nextBoolean());
        same(c, "client", " web ");
        return c;
    }

    private static List<Mutation> conversationMutations() {
        String at = "2026-03-09T10:00:00Z";
        List<Mutation> m = new ArrayList<>(List.of(
                new Mutation("blank title", "title", (c, r) -> c.data.put("title", " \t ")),
                new Mutation("121-char title", "title", (c, r) -> c.data.put("title", pad(r, core(r, 121)))),
                new Mutation("numeric title", "title", (c, r) -> c.data.put("title", 7)),
                new Mutation("missing archived", "archived", (c, r) -> c.data.remove("archived")),
                new Mutation("text archived", "archived", (c, r) -> c.data.put("archived", "false")),
                new Mutation("missing messages", "messages", (c, r) -> c.data.remove("messages")),
                new Mutation("empty messages", "messages", (c, r) -> c.data.put("messages", new ArrayList<>())),
                new Mutation("non-list messages", "messages", (c, r) -> c.data.put("messages", "hi")),
                new Mutation("41 messages", "messages", (c, r) -> {
                    List<Object> l = new ArrayList<>();
                    for (int i = 0; i < 41; i++) l.add(message("user", "hi", new UUID(7, i).toString(), at));
                    c.data.put("messages", l);
                }),
                new Mutation("non-object message", "messages", (c, r) -> {
                    List<Object> l = objects(c.data, "messages");
                    l.set(r.nextInt(l.size()), "hello");
                }),
                new Mutation("system role", "role", (c, r) -> msg(c, r).put("role", "system")),
                new Mutation("capitalized role", "role", (c, r) -> msg(c, r).put("role", "User")),
                new Mutation("missing role", "role", (c, r) -> msg(c, r).remove("role")),
                new Mutation("blank text", "text", (c, r) -> msg(c, r).put("text", " \n ")),
                new Mutation("4001-char text", "text", (c, r) -> msg(c, r).put("text", pad(r, core(r, 4001)))),
                new Mutation("missing text", "text", (c, r) -> msg(c, r).remove("text")),
                new Mutation("numeric text", "text", (c, r) -> msg(c, r).put("text", 5)),
                new Mutation("duplicate mid", "mid", (c, r) -> {
                    List<Map<String, Object>> l = list(c.data, "messages");
                    if (l.size() == 1) l.add(message("assistant", "ok", (String) l.get(0).get("mid"), at));
                    else { int j = 1 + r.nextInt(l.size() - 1); l.get(j).put("mid", l.get(r.nextInt(j)).get("mid")); }
                }),
                new Mutation("non-UUID mid", "mid", (c, r) -> msg(c, r).put("mid", "not-a-uuid")),
                new Mutation("non-canonical mid", "mid", (c, r) -> msg(c, r).put("mid", "1-1-1-1-1")),
                new Mutation("missing mid", "mid", (c, r) -> msg(c, r).remove("mid")),
                new Mutation("date-only at", "at", (c, r) -> msg(c, r).put("at", "2026-03-09")),
                new Mutation("missing at", "at", (c, r) -> msg(c, r).remove("at")),
                new Mutation("numeric at", "at", (c, r) -> msg(c, r).put("at", 1_700_000_000L))));
        return m;
    }

    private static Case memory(Random r) {
        Case c = new Case();
        trimmed(c, r, "text", core(r, pick(r, 1, 1000, 1 + r.nextInt(300))));
        int category = r.nextInt(CATEGORIES.size() + 1);
        if (category < CATEGORIES.size()) same(c, "category", CATEGORIES.get(category));
        if (r.nextInt(4) > 0) {
            int n = pick(r, 0, 1, 12, r.nextInt(13));
            List<Object> raw = new ArrayList<>(), exp = new ArrayList<>();
            for (int j = 0; j < n; j++) {
                String tag = (char) ('a' + j) + core(r, pick(r, 1, 30, 1 + r.nextInt(30)) - 1); // distinct first letter keeps tags unique
                raw.add(pad(r, tag));
                exp.add(tag);
            }
            c.data.put("tags", raw);
            c.expected.put("tags", exp);
        }
        for (String f : FLAGS) same(c, f, r.nextBoolean());
        same(c, "source", "chat");
        return c;
    }

    private static List<Mutation> memoryMutations() {
        List<Mutation> m = new ArrayList<>(List.of(
                new Mutation("missing text", "text", (c, r) -> c.data.remove("text")),
                new Mutation("blank text", "text", (c, r) -> c.data.put("text", "  \n")),
                new Mutation("1001-char text", "text", (c, r) -> c.data.put("text", pad(r, core(r, 1001)))),
                new Mutation("numeric text", "text", (c, r) -> c.data.put("text", 12)),
                new Mutation("capitalized category", "category", (c, r) -> c.data.put("category", "Fact")),
                new Mutation("empty category", "category", (c, r) -> c.data.put("category", "")),
                new Mutation("numeric category", "category", (c, r) -> c.data.put("category", 3)),
                new Mutation("non-list tags", "tags", (c, r) -> c.data.put("tags", "walk")),
                new Mutation("13 tags", "tags", (c, r) -> {
                    List<Object> t = new ArrayList<>();
                    for (int i = 0; i < 13; i++) t.add("t" + i);
                    c.data.put("tags", t);
                }),
                new Mutation("numeric tag", "tags", (c, r) -> c.data.put("tags", new ArrayList<>(List.of("ok", 5)))),
                new Mutation("blank tag", "tags", (c, r) -> c.data.put("tags", new ArrayList<>(List.of("ok", "   ")))),
                new Mutation("31-char tag", "tags", (c, r) -> c.data.put("tags", new ArrayList<>(List.of(pad(r, core(r, 31)))))),
                new Mutation("tags repeat after trim", "tags", (c, r) -> c.data.put("tags", new ArrayList<>(List.of("walk", " walk "))))));
        for (String f : FLAGS) {
            m.add(new Mutation("missing " + f, f, (c, r) -> c.data.remove(f)));
            m.add(new Mutation("text " + f, f, (c, r) -> c.data.put(f, "yes")));
        }
        return m;
    }

    private static Case planner(Random r) {
        Case c = new Case();
        c.date = r.nextInt(8) == 0 ? YEAR_END_MONDAY : MONDAY.plusWeeks(r.nextInt(121) - 60);
        switch (r.nextInt(5)) {
            case 0 -> { }
            case 1 -> { c.data.put("focus", " \n "); c.expected.put("focus", ""); }
            case 2 -> trimmed(c, r, "focus", core(r, 500));
            default -> trimmed(c, r, "focus", core(r, 1 + r.nextInt(499)));
        }
        if (r.nextInt(4) > 0) {
            int n = pick(r, 0, 1, 30, r.nextInt(31));
            List<Object> raw = new ArrayList<>(), exp = new ArrayList<>();
            for (int i = 0; i < n; i++) {
                String day = c.date.plusDays(pick(r, 0, 6, r.nextInt(7))).toString(), text = core(r, pick(r, 1, 200, 1 + r.nextInt(200)));
                boolean done = r.nextBoolean();
                Map<String, Object> rb = block(day, pad(r, text), done), eb = block(day, text, done);
                if (r.nextInt(5) == 0) { rb.put("color", "mint"); eb.put("color", "mint"); }
                raw.add(rb);
                exp.add(eb);
            }
            c.data.put("blocks", raw);
            c.expected.put("blocks", exp);
        }
        same(c, "theme", "calm");
        return c;
    }

    private static List<Mutation> plannerMutations() {
        return List.of(
                new Mutation("missing envelope date", "date", (c, r) -> c.date = null),
                new Mutation("non-Monday envelope date", "date", (c, r) -> c.date = c.date.plusDays(1 + r.nextInt(6))),
                new Mutation("501-char focus", "focus", (c, r) -> c.data.put("focus", pad(r, core(r, 501)))),
                new Mutation("numeric focus", "focus", (c, r) -> c.data.put("focus", 42)),
                new Mutation("non-list blocks", "blocks", (c, r) -> c.data.put("blocks", "monday")),
                new Mutation("31 blocks", "blocks", (c, r) -> {
                    List<Object> l = new ArrayList<>();
                    for (int i = 0; i < 31; i++) l.add(block(c.date.plusDays(i % 7).toString(), "b" + i, false));
                    c.data.put("blocks", l);
                }),
                new Mutation("non-object block", "blocks", (c, r) -> {
                    blockAt(c, r);
                    List<Object> l = objects(c.data, "blocks");
                    l.set(r.nextInt(l.size()), "x");
                }),
                new Mutation("block the day before the week", "blocks", (c, r) -> blockAt(c, r).put("date", c.date.minusDays(1).toString())),
                new Mutation("block the day after the week", "blocks", (c, r) -> blockAt(c, r).put("date", c.date.plusDays(7).toString())),
                new Mutation("slash block date", "date", (c, r) -> blockAt(c, r).put("date", c.date.toString().replace('-', '/'))),
                new Mutation("impossible block date", "date", (c, r) -> blockAt(c, r).put("date", c.date.getYear() + "-02-30")),
                new Mutation("missing block date", "date", (c, r) -> blockAt(c, r).remove("date")),
                new Mutation("blank block text", "text", (c, r) -> blockAt(c, r).put("text", "  ")),
                new Mutation("201-char block text", "text", (c, r) -> blockAt(c, r).put("text", pad(r, core(r, 201)))),
                new Mutation("missing block text", "text", (c, r) -> blockAt(c, r).remove("text")),
                new Mutation("numeric block text", "text", (c, r) -> blockAt(c, r).put("text", 5)),
                new Mutation("missing block done", "done", (c, r) -> blockAt(c, r).remove("done")),
                new Mutation("text block done", "done", (c, r) -> blockAt(c, r).put("done", "yes")));
    }

    // ---------------------------------------------------------------- helpers

    private static int pick(Random r, int... options) { return options[r.nextInt(options.length)]; }

    /** Text of exactly {@code len} characters that does not start or end with whitespace. */
    private static String core(Random r, int len) {
        StringBuilder b = new StringBuilder(len);
        for (int i = 0; i < len; i++) {
            String src = i == 0 || i == len - 1 ? ALPHA : MIDDLE;
            b.append(src.charAt(r.nextInt(src.length())));
        }
        return b.toString();
    }

    private static String pad(Random r, String s) { return PADS[r.nextInt(PADS.length)] + s + PADS[r.nextInt(PADS.length)]; }

    private static void trimmed(Case c, Random r, String key, String value) { c.data.put(key, pad(r, value)); c.expected.put(key, value); }

    private static void same(Case c, String key, Object value) { c.data.put(key, value); c.expected.put(key, value); }

    private static Map<String, Object> message(String role, String text, String mid, String at) {
        return new LinkedHashMap<>(Map.of("role", role, "text", text, "mid", mid, "at", at));
    }

    private static Map<String, Object> block(String date, String text, boolean done) {
        return new LinkedHashMap<>(Map.of("date", date, "text", text, "done", done));
    }

    private static Map<String, Object> msg(Case c, Random r) {
        List<Map<String, Object>> l = list(c.data, "messages");
        return l.get(r.nextInt(l.size()));
    }

    /** A random raw block, adding one valid block first when the payload has none. */
    private static Map<String, Object> blockAt(Case c, Random r) {
        if (!(c.data.get("blocks") instanceof List<?> existing) || existing.isEmpty()) {
            c.data.put("blocks", new ArrayList<>(List.of(block(c.date.toString(), "walk", false))));
        }
        List<Map<String, Object>> l = list(c.data, "blocks");
        return l.get(r.nextInt(l.size()));
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Map<String, Object> d, String key) { return (List<Map<String, Object>>) d.get(key); }

    @SuppressWarnings("unchecked")
    private static List<Object> objects(Map<String, Object> d, String key) { return (List<Object>) d.get(key); }

    private static Stream<Map<String, Object>> blocks(Map<String, Object> d) {
        return d.get("blocks") == null ? Stream.empty() : list(d, "blocks").stream();
    }

    private static Stream<Integer> lengthOf(Object v) { return v instanceof String s ? Stream.of(s.length()) : Stream.empty(); }

    private static void reaches(String type, Function<Fixture, Stream<Integer>> measure, int... bounds) {
        Set<Integer> seen = FIXTURES.stream().filter(f -> f.type().equals(type) && f.field() == null).flatMap(measure).collect(toSet());
        for (int b : bounds) assertTrue(seen.contains(b), () -> type + " valid fixtures never reach " + b);
    }

    private static ResponseStatusException outcome(Runnable check) {
        try { check.run(); return null; } catch (ResponseStatusException e) { return e; }
    }

    @SuppressWarnings("unchecked")
    private static <T> T deepCopy(T v) {
        Map<String, Object> map = new LinkedHashMap<>();
        if (v instanceof Map<?, ?> m) { m.forEach((k, x) -> map.put((String) k, deepCopy(x))); return (T) map; }
        if (v instanceof List<?> l) return (T) new ArrayList<>(l.stream().map(CompanionRulesTest::deepCopy).toList());
        return v;
    }
}
