package com.bloomly.ai;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.web.client.RestClient;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

/** GeminiClient.chat against a local stub server on an ephemeral port; no real network. */
class GeminiChatRequestTest {
    static final String KEY = "test-secret-key-123";
    static final String MESSAGE = "my private message about sleep";
    static final String MEMORY = "I prefer morning walks";

    final ObjectMapper json = new ObjectMapper();
    final AtomicReference<String> lastBody = new AtomicReference<>();
    final AtomicReference<String> lastPath = new AtomicReference<>();
    final AtomicReference<String> lastKey = new AtomicReference<>();
    final AtomicInteger status = new AtomicInteger(200);
    final AtomicReference<String> response = new AtomicReference<>("{}");
    HttpServer server;
    GeminiClient client;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", ex -> {
            lastPath.set(ex.getRequestURI().getPath());
            lastKey.set(ex.getRequestHeaders().getFirst("x-goog-api-key"));
            lastBody.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] out = response.get().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(status.get(), out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
        RestClient rc = RestClient.builder()
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .defaultHeader("x-goog-api-key", KEY)
                .defaultHeader("Content-Type", "application/json").build();
        client = new GeminiClient(rc, "gemini-test");
    }

    @AfterEach
    void stop() { server.stop(0); }

    static String reply(String text) {
        return "{\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":" + quote(text) + "}]}}]}";
    }

    static String quote(String s) {
        try { return new ObjectMapper().writeValueAsString(s); } catch (Exception e) { throw new RuntimeException(e); }
    }

    @Test
    void sendsSystemMemoryHistoryAndMessageInOrder() throws Exception {
        response.set(reply("  Hello friend!  \n"));
        List<AiClient.ChatTurn> history = List.of(
                new AiClient.ChatTurn("user", "hi bunny"),
                new AiClient.ChatTurn("assistant", "hello there"));
        String out = client.chat(history, MESSAGE, List.of(MEMORY, "  ", "Water goal is 2 litres"));

        assertEquals("Hello friend!", out);
        assertEquals("/v1beta/models/gemini-test:generateContent", lastPath.get());
        assertEquals(KEY, lastKey.get());
        JsonNode body = json.readTree(lastBody.get());
        assertEquals(ChatPrompt.SYSTEM, body.at("/systemInstruction/parts/0/text").asText());
        JsonNode contents = body.get("contents");
        assertEquals(4, contents.size());
        assertEquals("user", contents.get(0).get("role").asText());
        String context = contents.get(0).at("/parts/0/text").asText();
        assertTrue(context.contains(MEMORY) && context.contains("Water goal is 2 litres"));
        assertEquals("user", contents.get(1).get("role").asText());
        assertEquals("hi bunny", contents.get(1).at("/parts/0/text").asText());
        assertEquals("model", contents.get(2).get("role").asText());
        assertEquals("hello there", contents.get(2).at("/parts/0/text").asText());
        assertEquals("user", contents.get(3).get("role").asText());
        assertEquals(MESSAGE, contents.get(3).at("/parts/0/text").asText());

        response.set(reply("x".repeat(ChatPrompt.MAX_REPLY_CHARS + 50)));
        assertEquals(ChatPrompt.MAX_REPLY_CHARS, client.chat(List.of(), MESSAGE, List.of()).length());
    }

    @Test
    void noMemoriesMeansNoContextTurn() {
        Map<String, Object> body = GeminiClient.chatBody(List.of(new AiClient.ChatTurn("assistant", "earlier")), MESSAGE, List.of());
        JsonNode contents = json.valueToTree(body).get("contents");
        assertEquals(2, contents.size());
        assertEquals("model", contents.get(0).get("role").asText());
        assertEquals(MESSAGE, contents.get(1).at("/parts/0/text").asText());
    }

    @Test
    void failuresMapToAiFailedAndLogNoContent() {
        Logger logger = (Logger) LoggerFactory.getLogger(GeminiClient.class);
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        logger.addAppender(logs);
        try {
            status.set(500);
            response.set("{\"error\":{\"message\":\"boom " + MESSAGE + "\"}}");
            AiException e = assertThrows(AiException.class, () -> client.chat(List.of(), MESSAGE, List.of(MEMORY)));
            assertEquals("ai_failed", e.code());

            status.set(200);
            response.set("{\"candidates\":[]}");
            assertEquals("ai_failed", assertThrows(AiException.class, () -> client.chat(List.of(), MESSAGE, List.of(MEMORY))).code());
            response.set(reply("   "));
            assertEquals("ai_failed", assertThrows(AiException.class, () -> client.chat(List.of(), MESSAGE, List.of(MEMORY))).code());

            assertFalse(logs.list.isEmpty());
            for (ILoggingEvent ev : logs.list) {
                String text = ev.getFormattedMessage();
                assertFalse(text.contains(MESSAGE), text);
                assertFalse(text.contains(MEMORY), text);
                assertFalse(text.contains(KEY), text);
                assertNull(ev.getThrowableProxy());
            }
        } finally {
            logger.detachAppender(logs);
        }
    }
}
