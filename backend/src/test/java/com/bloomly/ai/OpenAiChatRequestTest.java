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
import org.springframework.http.HttpStatus;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** OpenAI chat against a local stub on an ephemeral port; no real network calls. */
class OpenAiChatRequestTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String SECRET_MESSAGE = "my secret message 7f3a";
    private static final String SECRET_MEMORY = "allergic to peanuts 9c1b";

    private HttpServer server;
    private final AtomicReference<String> requestBody = new AtomicReference<>();
    private volatile int status = 200;
    private volatile String responseBody = "{}";
    private OpenAiClient client;
    private ListAppender<ILoggingEvent> logs;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/chat/completions", ex -> {
            requestBody.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] out = responseBody.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(status, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
        RestClient rc = RestClient.builder()
                .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .defaultHeader("Content-Type", "application/json").build();
        client = new OpenAiClient(rc, "test-model", null);
        logs = new ListAppender<>();
        logs.start();
        ((Logger) LoggerFactory.getLogger(OpenAiClient.class)).addAppender(logs);
    }

    @AfterEach
    void stop() {
        ((Logger) LoggerFactory.getLogger(OpenAiClient.class)).detachAppender(logs);
        server.stop(0);
    }

    @Test
    void sendsSystemMemoriesHistoryThenUserAndReturnsTrimmedReply() throws Exception {
        responseBody = "{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"  Hello friend  \"}}]}";
        String reply = client.chat(
                List.of(new AiClient.ChatTurn("user", "first turn"), new AiClient.ChatTurn("assistant", "second turn")),
                SECRET_MESSAGE, List.of(SECRET_MEMORY, "likes morning walks"));

        assertThat(reply).isEqualTo("Hello friend");
        JsonNode body = JSON.readTree(requestBody.get());
        assertThat(body.path("model").asText()).isEqualTo("test-model");
        JsonNode msgs = body.path("messages");
        assertThat(msgs.size()).isEqualTo(5);
        assertThat(msgs.get(0).path("role").asText()).isEqualTo("system");
        assertThat(msgs.get(0).path("content").asText()).isEqualTo(ChatPrompt.SYSTEM);
        assertThat(msgs.get(1).path("role").asText()).isEqualTo("system");
        assertThat(msgs.get(1).path("content").asText())
                .startsWith(OpenAiClient.MEMORY_CONTEXT_HEADER)
                .contains("- " + SECRET_MEMORY, "- likes morning walks");
        assertThat(msgs.get(2).path("role").asText()).isEqualTo("user");
        assertThat(msgs.get(2).path("content").asText()).isEqualTo("first turn");
        assertThat(msgs.get(3).path("role").asText()).isEqualTo("assistant");
        assertThat(msgs.get(3).path("content").asText()).isEqualTo("second turn");
        assertThat(msgs.get(4).path("role").asText()).isEqualTo("user");
        assertThat(msgs.get(4).path("content").asText()).isEqualTo(SECRET_MESSAGE);
    }

    @Test
    void providerErrorMapsToAiFailedAndLogsNoContent() {
        status = 500;
        responseBody = "{\"error\":{\"message\":\"echo " + SECRET_MESSAGE + " " + SECRET_MEMORY + "\"}}";

        assertThatThrownBy(() -> client.chat(List.of(), SECRET_MESSAGE, List.of(SECRET_MEMORY)))
                .isInstanceOfSatisfying(AiException.class, e -> {
                    assertThat(e.code()).isEqualTo("ai_failed");
                    assertThat(e.status()).isEqualTo(HttpStatus.BAD_GATEWAY);
                    assertThat(e.getMessage()).doesNotContain(SECRET_MESSAGE, SECRET_MEMORY);
                });
        assertThat(logs.list).isNotEmpty();
        for (ILoggingEvent ev : logs.list) {
            assertThat(ev.getFormattedMessage()).doesNotContain(SECRET_MESSAGE, SECRET_MEMORY);
            assertThat(ev.getThrowableProxy()).isNull();
        }
    }

    @Test
    void emptyReplyMapsToAiFailedAndNoMemoriesSendsNoContextMessage() throws Exception {
        responseBody = "{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"   \"}}]}";

        assertThatThrownBy(() -> client.chat(List.of(), SECRET_MESSAGE, List.of()))
                .isInstanceOfSatisfying(AiException.class, e -> assertThat(e.code()).isEqualTo("ai_failed"));
        JsonNode msgs = JSON.readTree(requestBody.get()).path("messages");
        assertThat(msgs.size()).isEqualTo(2);
        assertThat(msgs.get(0).path("content").asText()).isEqualTo(ChatPrompt.SYSTEM);
        assertThat(msgs.get(1).path("role").asText()).isEqualTo("user");
        for (ILoggingEvent ev : logs.list) {
            assertThat(ev.getFormattedMessage()).doesNotContain(SECRET_MESSAGE);
        }
    }
}
