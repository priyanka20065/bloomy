package com.bloomly.ai;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

/** Requirements 2.7, 16.6: the default provider refuses chat with 503 ai_disabled. */
class NoopAiClientChatTest {

    @Test
    void chatIsRefusedWithAiDisabled() {
        NoopAiClient client = new NoopAiClient();
        assertFalse(client.enabled());

        AiException e = assertThrows(AiException.class, () -> client.chat(
                List.of(new AiClient.ChatTurn("user", "hi")), "hello", List.of("likes tea")));

        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, e.status());
        assertEquals(503, e.status().value());
        assertEquals("ai_disabled", e.code());
        assertEquals("The assistant is not set up yet", e.getMessage());
    }
}
