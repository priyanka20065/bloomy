package com.bloomly.ai;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class FoodScanParserTest {
    private static final ObjectMapper M = new ObjectMapper();

    @Test
    void clampsAndDropsInvalidItems() {
        String json = """
                {"items":[
                 {"name":"Roti","servingLabel":"2 rotis","grams":80,"kcal":240,"protein":8,"carbs":46,"fat":3,"fiber":5,"confidence":1.7},
                 {"name":"","kcal":10},
                 {"name":"No kcal"},
                 {"name":"Huge","kcal":999999,"protein":-4,"grams":"120","confidence":-1},
                 "junk"],
                 "notes":"approx"}
                """;
        FoodScanResult r = FoodScanParser.parse(json, "openai");
        assertEquals(2, r.items().size());
        assertEquals(1.0, r.items().get(0).confidence());
        FoodScanResult.Item huge = r.items().get(1);
        assertEquals(5000, huge.kcal());
        assertEquals(0, huge.protein());
        assertEquals(120, huge.grams());
        assertEquals(0, huge.confidence());
        assertEquals("approx", r.notes());
    }

    @Test
    void capsItemsAndNameLength() {
        StringBuilder sb = new StringBuilder("{\"items\":[");
        for (int i = 0; i < 20; i++) sb.append(i > 0 ? "," : "").append("{\"name\":\"").append("x".repeat(300)).append("\",\"kcal\":1}");
        sb.append("]}");
        FoodScanResult r = FoodScanParser.parse(sb.toString(), "gemini");
        assertEquals(15, r.items().size());
        assertEquals(120, r.items().get(0).name().length());
    }

    @Test
    void toleratesCodeFences() {
        FoodScanResult r = FoodScanParser.parse("```json\n{\"items\":[{\"name\":\"Dal\",\"kcal\":150}]}\n```", "openai");
        assertEquals("Dal", r.items().get(0).name());
    }

    @Test
    void rejectsGarbage() {
        for (String s : new String[]{null, "", "sorry", "{\"items\":5}", "{\"nope\":[]}", "{bad json}"})
            assertEquals("ai_failed", assertThrows(AiException.class, () -> FoodScanParser.parse(s, "x")).code());
    }

    @Test
    void parsesOpenAiShape() throws Exception {
        String res = "{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"{\\\"items\\\":[{\\\"name\\\":\\\"Idli\\\",\\\"kcal\\\":120}]}\"}}]}";
        String text = OpenAiClient.extractText(M.readTree(res));
        assertEquals("Idli", FoodScanParser.parse(text, "openai").items().get(0).name());
        assertNull(OpenAiClient.extractText(M.readTree("{\"choices\":[]}")));
    }

    @Test
    void parsesGeminiShape() throws Exception {
        String res = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"items\\\":[{\\\"name\\\":\\\"Poha\\\",\\\"kcal\\\":250}\"},{\"text\":\"]}\"}]}}]}";
        String text = GeminiClient.extractText(M.readTree(res));
        assertEquals("Poha", FoodScanParser.parse(text, "gemini").items().get(0).name());
        assertNull(GeminiClient.extractText(M.readTree("{\"candidates\":[]}")));
    }

    @Test
    void rateLimiterSlidesWindow() {
        ScanRateLimiter l = new ScanRateLimiter(2, 1000);
        UUID u = UUID.randomUUID();
        assertTrue(l.tryAcquire(u, 0));
        assertTrue(l.tryAcquire(u, 10));
        assertFalse(l.tryAcquire(u, 500));
        assertTrue(l.tryAcquire(u, 1001));
        assertTrue(l.tryAcquire(UUID.randomUUID(), 500));
    }
}
