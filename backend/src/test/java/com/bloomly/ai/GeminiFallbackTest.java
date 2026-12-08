package com.bloomly.ai;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ConcurrentHashMap;

import static org.junit.jupiter.api.Assertions.*;

/** Model fallback in GeminiClient against a local stub server on an ephemeral port. */
class GeminiFallbackTest {
    final Map<String, Integer> statusByModel = new ConcurrentHashMap<>();
    final Map<String, String> bodyByModel = new ConcurrentHashMap<>();
    final List<String> calls = new CopyOnWriteArrayList<>();
    HttpServer server;
    RestClient rc;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            String model = path.substring(path.lastIndexOf('/') + 1).replace(":generateContent", "");
            calls.add(model);
            ex.getRequestBody().readAllBytes();
            int st = statusByModel.getOrDefault(model, 200);
            String body = st == 200 ? bodyByModel.getOrDefault(model, GeminiChatRequestTest.reply("ok from " + model)) : "{\"error\":{}}";
            byte[] out = body.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(st, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
        rc = RestClient.builder().baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .defaultHeader("Content-Type", "application/json").build();
    }

    @AfterEach
    void stop() { server.stop(0); }

    String chat(GeminiClient c) { return c.chat(List.of(), "hello", List.of()); }

    @Test
    void firstModel503ThenSecondSucceeds() {
        statusByModel.put("a", 503);
        assertEquals("ok from b", chat(new GeminiClient(rc, "a,b,c")));
        assertEquals(List.of("a", "b"), calls);
    }

    @Test
    void notFoundFallsBackAndStopsAtFirstSuccess() {
        statusByModel.put("a", 404);
        statusByModel.put("b", 429);
        assertEquals("ok from c", chat(new GeminiClient(rc, " a , b , c ")));
        assertEquals(List.of("a", "b", "c"), calls);
    }

    @Test
    void emptyReplyFallsBack() {
        bodyByModel.put("a", "{\"candidates\":[]}");
        assertEquals("ok from b", chat(new GeminiClient(rc, "a,b")));
    }

    @Test
    void badRequestAndAuthErrorsDoNotFallBack() {
        for (int st : new int[]{400, 401, 403}) {
            calls.clear();
            statusByModel.put("a", st);
            AiException e = assertThrows(AiException.class, () -> chat(new GeminiClient(rc, "a,b")));
            assertEquals("ai_failed", e.code());
            assertEquals(List.of("a"), calls);
        }
    }

    @Test
    void allModelsFailingRaisesExistingErrors() {
        statusByModel.put("a", 503);
        statusByModel.put("b", 500);
        // The default models are appended as a last resort, so they must fail too for the whole chain to fail.
        for (String d : GeminiClient.DEFAULT_MODEL.split(",")) statusByModel.put(d, 503);
        GeminiClient c = new GeminiClient(rc, "a,b");
        List<String> chain = c.models();
        assertEquals("ai_failed", assertThrows(AiException.class, () -> chat(c)).code());
        assertEquals("ai_failed", assertThrows(AiException.class, () -> c.transcribe(new byte[]{1}, "audio/webm", null)).code());
        assertEquals("ai_failed", assertThrows(AiException.class, () -> c.analyzeFood(new byte[]{1}, "image/png", null)).code());
        List<String> expected = new java.util.ArrayList<>();
        for (int i = 0; i < 3; i++) expected.addAll(chain);
        assertEquals(expected, calls);
    }

    @Test
    void transcribeAndFoodScanFallBack() {
        statusByModel.put("a", 503);
        assertEquals("ok from b", new GeminiClient(rc, "a,b").transcribe(new byte[]{1}, "audio/webm", null));
        bodyByModel.put("b", GeminiChatRequestTest.reply("{\"items\":[]}"));
        assertNotNull(new GeminiClient(rc, "a,b").analyzeFood(new byte[]{1}, "image/png", null));
    }

    @Test
    void blankModelUsesDefaultList() {
        assertEquals(List.of("gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"),
                new GeminiClient(rc, "").models());
        assertEquals(new GeminiClient(rc, null).models(), new GeminiClient(rc, " , ").models());
        assertEquals("ok from gemini-3.5-flash", chat(new GeminiClient(rc, "")));
    }

    @Test
    @SuppressWarnings("unchecked")
    void gemini3ModelsGetLowThinkingOthersUnchanged() {
        Map<String, Object> body = Map.of("contents", List.of(), "generationConfig", Map.of("temperature", 0.2));
        Map<String, Object> g3 = GeminiClient.forModel(body, "gemini-3.5-flash");
        Map<String, Object> gc = (Map<String, Object>) g3.get("generationConfig");
        assertEquals(0.2, gc.get("temperature"));
        assertEquals(Map.of("thinkingLevel", "low"), gc.get("thinkingConfig"));
        assertEquals(body, GeminiClient.forModel(body, "gemini-2.5-flash"));
        assertEquals(body, GeminiClient.forModel(body, "only"));
    }

    @Test
    void singleModelStillWorks() {
        // A configured model is tried first; the defaults follow it as a last resort, without duplicates.
        assertEquals(List.of("only", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"),
                new GeminiClient(rc, "only").models());
        assertEquals(List.of("gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-lite"),
                new GeminiClient(rc, "gemini-3.1-flash-lite").models());
        assertEquals("ok from only", chat(new GeminiClient(rc, "only")));
    }

    @Test
    void budgetStopsTheChainEarly() {
        statusByModel.put("a", 503);
        GeminiClient c = new GeminiClient(rc, "a,b", 12_000, 10_000);
        assertEquals("ai_failed", assertThrows(AiException.class, () -> chat(c)).code());
        assertEquals(List.of("a"), calls);
    }
}