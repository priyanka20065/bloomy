// Feature: phase-10-polish-release, Property 14: The prod guard fails startup exactly on unsafe secrets
package com.bloomly.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.io.ClassPathResource;
import org.yaml.snakeyaml.Yaml;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Property 14: under the {@code prod} profile the {@link ProdSecretsGuard} fails startup exactly when
 * the JWT secret is the development value or shorter than 32 UTF-8 bytes, or the files key is the
 * development value. The failure names the offending variable and contains no secret value. Outside
 * the prod profile the guard is not registered and never fails startup.
 *
 * <p>**Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 27.19**
 */
class ProdSecretsGuardTest {

    private static final String ASCII =
            "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_+/";
    private static final String E_ACUTE = "\u00e9";          // 2 bytes in UTF-8
    private static final String EMOJI = "\uD83D\uDE00";      // 4 bytes in UTF-8, 2 UTF-16 chars

    /** Builds a context holding only the guard, with the given secrets and active profiles. */
    private static ApplicationContextRunner runner(String jwtSecret, String filesKey, String... profiles) {
        return new ApplicationContextRunner()
                .withInitializer(ctx -> {
                    ctx.getEnvironment().getPropertySources().addFirst(new MapPropertySource("secrets",
                            Map.of("bloomly.jwt.secret", jwtSecret, "bloomly.files.key", filesKey)));
                    ctx.getEnvironment().setActiveProfiles(profiles);
                })
                .withUserConfiguration(ProdSecretsGuard.class);
    }

    /** Oracle written from the requirements: the variable that must be named, or null when safe. */
    private static String expectedOffender(String jwtSecret, String filesKey) {
        if (jwtSecret.equals(ProdSecretsGuard.DEV_JWT_SECRET)) return "JWT_SECRET";
        if (jwtSecret.getBytes(StandardCharsets.UTF_8).length < 32) return "JWT_SECRET";
        if (filesKey.equals(ProdSecretsGuard.DEV_FILES_KEY)) return "FILES_KEY";
        return null;
    }

    private static String ascii(Random random, int length) {
        StringBuilder sb = new StringBuilder(length);
        for (int i = 0; i < length; i++) sb.append(ASCII.charAt(random.nextInt(ASCII.length())));
        return sb.toString();
    }

    private static String randomFilesKey(Random random) {
        byte[] key = new byte[32];
        random.nextBytes(key);
        return java.util.Base64.getEncoder().encodeToString(key);
    }

    /** Hand-picked boundary secrets crossed with every files key kind, plus seeded random mixes. */
    static Stream<Arguments> secretCombinations() {
        Random random = new Random(0x14_24L);
        List<String> jwtSecrets = List.of(
                ProdSecretsGuard.DEV_JWT_SECRET,
                "",
                ascii(random, 31),                       // 31 bytes: fails
                ascii(random, 32),                       // 32 bytes: passes
                ascii(random, 64),
                E_ACUTE.repeat(11),                      // 22 bytes: fails
                E_ACUTE.repeat(15) + "x",                // 31 bytes: fails
                E_ACUTE.repeat(16),                      // 32 bytes: passes
                EMOJI.repeat(7),                         // 28 bytes: fails
                EMOJI.repeat(8));                        // 32 bytes (16 chars): passes
        List<String> filesKeys = List.of(
                ProdSecretsGuard.DEV_FILES_KEY,
                randomFilesKey(random),
                randomFilesKey(random));

        List<Arguments> cases = new ArrayList<>();
        for (String jwt : jwtSecrets) {
            for (String files : filesKeys) cases.add(Arguments.of(jwt, files));
        }
        // Random mixes of 1-, 2- and 4-byte characters around the 32-byte boundary.
        String[] pieces = {"a", "Z", "7", E_ACUTE, "\u00fc", EMOJI};
        for (int i = 0; i < 40; i++) {
            StringBuilder jwt = new StringBuilder();
            int count = 4 + random.nextInt(30);
            for (int c = 0; c < count; c++) jwt.append(pieces[random.nextInt(pieces.length)]);
            String files = random.nextInt(4) == 0 ? ProdSecretsGuard.DEV_FILES_KEY : randomFilesKey(random);
            cases.add(Arguments.of(jwt.toString(), files));
        }
        return cases.stream();
    }

    @ParameterizedTest(name = "[{index}] prod guard decision matches the rules")
    @MethodSource("secretCombinations")
    void prodGuardFailsExactlyOnUnsafeSecrets(String jwtSecret, String filesKey) {
        String offender = expectedOffender(jwtSecret, filesKey);

        runner(jwtSecret, filesKey, "prod").run(context -> {
            Throwable failure = context.getStartupFailure();
            if (offender == null) {
                assertNull(failure, () -> "safe secrets must start: " + failure);
                assertNotNull(context.getBean(ProdSecretsGuard.class));
                return;
            }
            assertNotNull(failure, "unsafe secrets must fail startup, expected " + offender);

            Throwable root = failure;
            while (root.getCause() != null) root = root.getCause();
            assertTrue(root instanceof IllegalStateException, () -> "root cause: " + failure);
            String message = root.getMessage();
            assertTrue(message.contains(offender), () -> "message must name " + offender + ": " + message);
            String other = offender.equals("JWT_SECRET") ? "FILES_KEY" : "JWT_SECRET";
            assertFalse(message.contains(other), () -> "message must name only " + offender + ": " + message);

            // No secret value anywhere in the failure chain.
            for (Throwable t = failure; t != null; t = t.getCause()) {
                String text = String.valueOf(t.getMessage());
                if (!jwtSecret.isEmpty()) assertFalse(text.contains(jwtSecret), "JWT secret leaked: " + t);
                assertFalse(text.contains(filesKey), "files key leaked: " + t);
            }
        });
    }

    @ParameterizedTest(name = "guard absent under profiles {0}")
    @MethodSource("nonProdProfiles")
    void guardIsAbsentOutsideProd(String[] profiles) {
        // Development secrets and a too-short secret are tolerated outside prod.
        for (String jwt : List.of(ProdSecretsGuard.DEV_JWT_SECRET, "short")) {
            runner(jwt, ProdSecretsGuard.DEV_FILES_KEY, profiles).run(context -> {
                assertNull(context.getStartupFailure(), "non-prod context must start");
                assertTrue(context.getBeansOfType(ProdSecretsGuard.class).isEmpty(), "guard must be absent");
            });
        }
    }

    static Stream<Arguments> nonProdProfiles() {
        return Stream.of(
                Arguments.of((Object) new String[0]),
                Arguments.of((Object) new String[] {"h2"}),
                Arguments.of((Object) new String[] {"dev", "production"}));
    }

    @Test
    void prodYamlDeclaresSecretsWithoutDefaults() throws IOException {
        ClassPathResource resource = new ClassPathResource("application-prod.yml");
        assertTrue(resource.exists(), "application-prod.yml must be on the classpath");
        String text = resource.getContentAsString(StandardCharsets.UTF_8);
        for (String variable : List.of("JWT_SECRET", "FILES_KEY", "DB_PASSWORD")) {
            assertTrue(text.contains("${" + variable + "}"), "missing ${" + variable + "}");
            assertFalse(text.contains("${" + variable + ":"), variable + " must have no default");
        }

        Map<String, Object> yaml;
        try (InputStream in = resource.getInputStream()) {
            yaml = new Yaml().load(in);
        }
        assertEquals("${JWT_SECRET}", at(yaml, "bloomly", "jwt", "secret"));
        assertEquals("${FILES_KEY}", at(yaml, "bloomly", "files", "key"));
        assertEquals("${DB_PASSWORD}", at(yaml, "spring", "datasource", "password"));
    }

    @Test
    void devDefaultsStayOutsideProd() throws IOException {
        String text = new ClassPathResource("application.yml").getContentAsString(StandardCharsets.UTF_8);
        assertTrue(text.contains("${JWT_SECRET:" + ProdSecretsGuard.DEV_JWT_SECRET + "}"));
        assertTrue(text.contains("${FILES_KEY:" + ProdSecretsGuard.DEV_FILES_KEY + "}"));
        assertTrue(text.contains("${DB_PASSWORD:"));
    }

    @SuppressWarnings("unchecked")
    private static Object at(Map<String, Object> map, String... path) {
        Object node = map;
        for (String key : path) {
            assertTrue(node instanceof Map, "missing " + String.join(".", path));
            node = ((Map<String, Object>) node).get(key);
        }
        return node;
    }
}
