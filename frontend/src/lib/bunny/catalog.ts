/** Item_Catalog: every bunny item, its unlock rule, and how stored profile selections resolve to rendered values. */
import type { BloomlyProfile } from '../profile'

export type ItemCategory = 'outfit' | 'bow' | 'hat' | 'accessory' | 'background'
export type ItemId = `${ItemCategory}:${string}`
export type ActivityMetric = 'onboardingCompleted' | 'activeDays' | 'waterGoalDays' | 'mealsLogged' | 'periodDaysLogged'
export interface UnlockRule {
  metric: ActivityMetric
  threshold: number
}
export interface CatalogItem {
  id: ItemId
  category: ItemCategory
  value: string
  label: string
  /** Present only on Unlockable_Items. Starter_Items have no rule. */
  unlock?: UnlockRule
}
/** Resolved selections: every field holds a catalog value the user may wear. */
export interface BunnyLook {
  outfit: string
  bow: string
  hat: string
  accessory: string
  background: string
}

export const CATEGORIES: ItemCategory[] = ['outfit', 'bow', 'hat', 'accessory', 'background']
export const CATEGORY_KEY = {
  outfit: 'bunnyOutfit',
  bow: 'bunnyBow',
  hat: 'bunnyHat',
  accessory: 'bunnyAccessory',
  background: 'bunnyBackground',
} as const satisfies Record<ItemCategory, keyof BloomlyProfile>
export const CATEGORY_LABEL = {
  outfit: 'Outfit',
  bow: 'Bow',
  hat: 'Hat',
  accessory: 'Accessory',
  background: 'Background',
} as const satisfies Record<ItemCategory, string>
export const CATEGORY_DEFAULT = {
  outfit: 'none',
  bow: 'none',
  hat: 'none',
  accessory: 'none',
  background: 'garden',
} as const satisfies Record<ItemCategory, string>

export const itemId = (c: ItemCategory, v: string): ItemId => `${c}:${v}`

const starter = (category: ItemCategory, value: string, label: string): CatalogItem => ({
  id: itemId(category, value),
  category,
  value,
  label,
})
const unlockable = (category: ItemCategory, value: string, label: string, metric: ActivityMetric, threshold: number): CatalogItem => ({
  id: itemId(category, value),
  category,
  value,
  label,
  unlock: { metric, threshold },
})

/** 15 Starter_Items and 16 Unlockable_Items, grouped by category in display order. */
export const ITEM_CATALOG: readonly CatalogItem[] = [
  starter('outfit', 'none', 'No outfit'),
  starter('outfit', 'bow', 'Neck bow'),
  starter('outfit', 'flower crown', 'Flower crown'),
  starter('outfit', 'hoodie', 'Hoodie'),
  unlockable('outfit', 'raincoat', 'Raincoat', 'activeDays', 3),
  unlockable('outfit', 'cozy pajamas', 'Cozy pajamas', 'periodDaysLogged', 1),
  unlockable('outfit', 'star sweater', 'Star sweater', 'activeDays', 14),

  starter('bow', 'none', 'No bow'),
  starter('bow', 'pink ribbon', 'Pink ribbon'),
  unlockable('bow', 'polka dot bow', 'Polka dot bow', 'onboardingCompleted', 1),
  unlockable('bow', 'daisy bow', 'Daisy bow', 'waterGoalDays', 3),

  starter('hat', 'none', 'No hat'),
  unlockable('hat', 'party hat', 'Party hat', 'onboardingCompleted', 1),
  unlockable('hat', 'sleep cap', 'Sleep cap', 'activeDays', 7),
  unlockable('hat', 'sun hat', 'Sun hat', 'waterGoalDays', 7),
  unlockable('hat', 'chef hat', 'Chef hat', 'mealsLogged', 10),

  starter('accessory', 'none', 'No accessory'),
  starter('accessory', 'glasses', 'Glasses'),
  starter('accessory', 'scarf', 'Scarf'),
  starter('accessory', 'heart badge', 'Heart badge'),
  unlockable('accessory', 'water bottle', 'Water bottle', 'waterGoalDays', 1),
  unlockable('accessory', 'cozy blanket', 'Cozy blanket', 'periodDaysLogged', 3),
  unlockable('accessory', 'picnic basket', 'Picnic basket', 'mealsLogged', 25),

  starter('background', 'garden', 'Garden'),
  starter('background', 'clouds', 'Clouds'),
  starter('background', 'night sky', 'Night sky'),
  starter('background', 'blossom', 'Blossom'),
  unlockable('background', 'beach', 'Beach', 'waterGoalDays', 14),
  unlockable('background', 'moonlight', 'Moonlight', 'periodDaysLogged', 5),
  unlockable('background', 'rainbow', 'Rainbow', 'activeDays', 30),
  unlockable('background', 'picnic', 'Picnic', 'mealsLogged', 50),
]

const BY_ID: ReadonlyMap<string, CatalogItem> = new Map(ITEM_CATALOG.map((i) => [i.id, i]))

export const findItem = (id: string): CatalogItem | undefined => BY_ID.get(id)

/**
 * Item_Ids of every Unlockable_Item, in catalog order.
 * Must match UNLOCKABLE_IDS in backend com/bloomly/web/BunnyItems.java. Append-only: never remove an id.
 */
export const UNLOCKABLE_IDS: readonly ItemId[] = ITEM_CATALOG.filter((i) => i.unlock).map((i) => i.id)

export const isSelectable = (item: CatalogItem, unlocked: readonly string[]): boolean =>
  !item.unlock || unlocked.includes(item.id)

/** Value to render: the raw value if it is a catalog value of this category that the user may select, else the default (1.10). */
export function resolveSelection(c: ItemCategory, raw: unknown, unlocked: readonly string[]): string {
  const item = typeof raw === 'string' ? findItem(itemId(c, raw)) : undefined
  return item && isSelectable(item, unlocked) ? item.value : CATEGORY_DEFAULT[c]
}

export function resolveLook(p: Partial<BloomlyProfile>): BunnyLook {
  const unlocked = p.bunnyUnlocked ?? []
  return {
    outfit: resolveSelection('outfit', p.bunnyOutfit, unlocked),
    bow: resolveSelection('bow', p.bunnyBow, unlocked),
    hat: resolveSelection('hat', p.bunnyHat, unlocked),
    accessory: resolveSelection('accessory', p.bunnyAccessory, unlocked),
    background: resolveSelection('background', p.bunnyBackground, unlocked),
  }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** Unlock_Rule in plain English (9.5). */
export function unlockText(r: UnlockRule): string {
  const n = r.threshold
  switch (r.metric) {
    case 'onboardingCompleted':
      return 'Finish setting up Bloomly'
    case 'activeDays':
      return `Open Bloomly on ${n} ${plural(n, 'day', 'different days')}`
    case 'waterGoalDays':
      return `Reach your water goal on ${n} ${plural(n, 'day', 'days')}`
    case 'mealsLogged':
      return `Log ${n} ${plural(n, 'meal', 'meals')}`
    case 'periodDaysLogged':
      return `Log symptoms on ${n} ${plural(n, 'period day', 'period days')}`
  }
}
