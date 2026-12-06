package com.bloomly.ai;

import java.util.List;

/** Validated output of a food-photo analysis. Values are estimates. */
public record FoodScanResult(String provider, List<Item> items, String notes) {
    public record Item(String name, String servingLabel, double grams, double kcal, double protein,
                       double carbs, double fat, double fiber, double confidence) {}
}
