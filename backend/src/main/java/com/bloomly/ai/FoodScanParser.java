package com.bloomly.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.List;

/** Parses model text into a validated, clamped {@link FoodScanResult}. Bad items are dropped. */
public final class FoodScanParser {
    private FoodScanParser() {}

    static final int MAX_ITEMS = 15, MAX_NAME = 120, MAX_LABEL = 60, MAX_NOTES = 300;
    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** @throws AiException ai_failed when the text is not the expected JSON object. */
    public static FoodScanResult parse(String text, String provider) {
        JsonNode root = readObject(text);
        JsonNode arr = root.get("items");
        if (arr == null || !arr.isArray()) throw AiException.failed();
        List<FoodScanResult.Item> items = new ArrayList<>();
        for (JsonNode n : arr) {
            if (items.size() >= MAX_ITEMS) break;
            FoodScanResult.Item it = item(n);
            if (it != null) items.add(it);
        }
        return new FoodScanResult(provider, List.copyOf(items), clean(root.get("notes"), MAX_NOTES));
    }

    private static JsonNode readObject(String text) {
        if (text == null) throw AiException.failed();
        int a = text.indexOf('{'), b = text.lastIndexOf('}');
        if (a < 0 || b <= a) throw AiException.failed();
        try {
            JsonNode n = MAPPER.readTree(text.substring(a, b + 1));
            if (n == null || !n.isObject()) throw AiException.failed();
            return n;
        } catch (java.io.IOException e) {
            throw AiException.failed();
        }
    }

    private static FoodScanResult.Item item(JsonNode n) {
        if (n == null || !n.isObject()) return null;
        String name = clean(n.get("name"), MAX_NAME);
        if (name.isEmpty()) return null;
        Double kcal = num(n.get("kcal"));
        if (kcal == null) return null; // an item without calories is useless for logging
        String label = clean(n.get("servingLabel"), MAX_LABEL);
        return new FoodScanResult.Item(name, label,
                clamp(num(n.get("grams")), 0, 10000), clamp(kcal, 0, 5000),
                clamp(num(n.get("protein")), 0, 1000), clamp(num(n.get("carbs")), 0, 1000),
                clamp(num(n.get("fat")), 0, 1000), clamp(num(n.get("fiber")), 0, 1000),
                clamp(num(n.get("confidence")), 0, 1) );
    }

    private static Double num(JsonNode v) {
        if (v == null || v.isNull()) return null;
        double d;
        if (v.isNumber()) d = v.asDouble();
        else if (v.isTextual()) {
            try { d = Double.parseDouble(v.asText().trim()); } catch (NumberFormatException e) { return null; }
        } else return null;
        return Double.isNaN(d) || Double.isInfinite(d) ? null : d;
    }

    /** Missing values become the lower bound; results are rounded to one decimal (two for confidence). */
    private static double clamp(Double v, double min, double max) {
        double x = v == null ? min : Math.min(max, Math.max(min, v));
        return Math.round(x * 100.0) / 100.0;
    }

    private static String clean(JsonNode v, int max) {
        if (v == null || !v.isTextual()) return "";
        String s = v.asText().replaceAll("\\p{Cntrl}", " ").trim();
        return s.length() > max ? s.substring(0, max).trim() : s;
    }
}
