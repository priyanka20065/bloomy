package com.bloomly.web;

import java.util.Set;

/** Unlockable bunny Item_Ids. Must match UNLOCKABLE_IDS in frontend src/lib/bunny/catalog.ts. Append-only: never remove an id. */
final class BunnyItems {
    private BunnyItems() {}

    static final Set<String> UNLOCKABLE_IDS = Set.of(
        "outfit:raincoat", "outfit:cozy pajamas", "outfit:star sweater",
        "bow:polka dot bow", "bow:daisy bow",
        "hat:party hat", "hat:sleep cap", "hat:sun hat", "hat:chef hat",
        "accessory:water bottle", "accessory:cozy blanket", "accessory:picnic basket",
        "background:beach", "background:moonlight", "background:rainbow", "background:picnic");
}
