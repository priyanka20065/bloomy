import { render } from '@testing-library/react'
import fc from 'fast-check'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { BunnyFigure } from '../components/bunny/BunnyFigure'
import { BACKGROUND_AREA, ITEM_LAYERS, ItemSwatch, SAFE_AREA, itemLayer, type ItemBounds } from '../components/bunny/items'
import {
  CATEGORIES,
  CATEGORY_DEFAULT,
  ITEM_CATALOG,
  UNLOCKABLE_IDS,
  findItem,
  itemId,
  resolveLook,
  resolveSelection,
  type BunnyLook,
  type ItemCategory,
} from '../lib/bunny/catalog'
import { ACCESSORIES, BACKGROUNDS, OUTFITS } from '../lib/onboarding'
import { ISO_DATE, parseProfile } from '../lib/profile'

const STARTERS: Record<ItemCategory, string[]> = {
  outfit: ['none', 'bow', 'flower crown', 'hoodie'],
  bow: ['none', 'pink ribbon'],
  hat: ['none'],
  accessory: ['none', 'glasses', 'scarf', 'heart badge'],
  background: ['garden', 'clouds', 'night sky', 'blossom'],
}

const UNLOCKABLES: [string, string, number][] = [
  ['outfit:raincoat', 'activeDays', 3],
  ['outfit:cozy pajamas', 'periodDaysLogged', 1],
  ['outfit:star sweater', 'activeDays', 14],
  ['bow:polka dot bow', 'onboardingCompleted', 1],
  ['bow:daisy bow', 'waterGoalDays', 3],
  ['hat:party hat', 'onboardingCompleted', 1],
  ['hat:sleep cap', 'activeDays', 7],
  ['hat:sun hat', 'waterGoalDays', 7],
  ['hat:chef hat', 'mealsLogged', 10],
  ['accessory:water bottle', 'waterGoalDays', 1],
  ['accessory:cozy blanket', 'periodDaysLogged', 3],
  ['accessory:picnic basket', 'mealsLogged', 25],
  ['background:beach', 'waterGoalDays', 14],
  ['background:moonlight', 'periodDaysLogged', 5],
  ['background:rainbow', 'activeDays', 30],
  ['background:picnic', 'mealsLogged', 50],
]

describe('bunny catalog: items and rules', () => {
  it('contains exactly the 15 Starter_Items, with no unlock rule (8.1)', () => {
    const starters = ITEM_CATALOG.filter((i) => !i.unlock).map((i) => i.id)
    const expected = CATEGORIES.flatMap((c) => STARTERS[c].map((v) => itemId(c, v)))
    expect(new Set(starters)).toEqual(new Set(expected))
    expect(starters).toHaveLength(15)
  })

  it('contains exactly the 16 Unlockable_Items with their rules (8.2)', () => {
    const actual = ITEM_CATALOG.filter((i) => i.unlock).map((i) => [i.id, i.unlock!.metric, i.unlock!.threshold])
    expect(new Set(actual.map((a) => JSON.stringify(a)))).toEqual(new Set(UNLOCKABLES.map((u) => JSON.stringify(u))))
    expect(actual).toHaveLength(16)
    expect(new Set(UNLOCKABLE_IDS)).toEqual(new Set(UNLOCKABLES.map((u) => u[0])))
  })

  it('has unique ids that match category and value', () => {
    expect(new Set(ITEM_CATALOG.map((i) => i.id)).size).toBe(ITEM_CATALOG.length)
    for (const i of ITEM_CATALOG) expect(i.id).toBe(itemId(i.category, i.value))
  })

  it('keeps every onboarding step 9 value as a Starter_Item (8.3)', () => {
    const groups: [ItemCategory, readonly string[]][] = [
      ['outfit', OUTFITS],
      ['accessory', ACCESSORIES],
      ['background', BACKGROUNDS],
    ]
    for (const [c, values] of groups)
      for (const v of values) {
        const item = findItem(itemId(c, v))
        expect(item, `${c}:${v}`).toBeDefined()
        expect(item!.unlock, `${c}:${v}`).toBeUndefined()
        expect(resolveSelection(c, v, [])).toBe(v)
      }
  })
})

describe('bunny catalog: selection resolution', () => {
  it('resolves unknown or wrongly typed values to the category default (1.10)', () => {
    for (const c of CATEGORIES) {
      expect(resolveSelection(c, 'tuxedo', [])).toBe(CATEGORY_DEFAULT[c])
      expect(resolveSelection(c, undefined, [])).toBe(CATEGORY_DEFAULT[c])
      expect(resolveSelection(c, 42, [])).toBe(CATEGORY_DEFAULT[c])
    }
    // A value from another category is not valid here.
    expect(resolveSelection('hat', 'glasses', [])).toBe('none')
  })

  it('resolves a locked Unlockable_Item to the default and an unlocked one to itself (1.10)', () => {
    expect(resolveSelection('hat', 'sun hat', [])).toBe('none')
    expect(resolveSelection('hat', 'sun hat', ['background:beach'])).toBe('none')
    expect(resolveSelection('hat', 'sun hat', ['hat:sun hat'])).toBe('sun hat')
    expect(resolveSelection('background', 'beach', [])).toBe('garden')
  })

  it('resolves a whole profile look', () => {
    expect(
      resolveLook({
        bunnyOutfit: 'hoodie',
        bunnyBow: 'daisy bow',
        bunnyHat: 'party hat',
        bunnyAccessory: 'unknown',
        bunnyBackground: 'moonlight',
        bunnyUnlocked: ['hat:party hat'],
      }),
    ).toEqual({ outfit: 'hoodie', bow: 'none', hat: 'party hat', accessory: 'none', background: 'garden' })
    expect(resolveLook({})).toEqual(CATEGORY_DEFAULT)
  })
})

const javaSources = import.meta.glob<string>('../../../backend/src/main/java/com/bloomly/web/BunnyItems.java', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const javaSource = Object.values(javaSources)[0]

/** Quoted ids inside `UNLOCKABLE_IDS = Set.of(...)`. */
function javaUnlockableIds(src: string): string[] {
  const block = /UNLOCKABLE_IDS\s*=\s*Set\.of\(([^)]*)\)/.exec(src)
  if (!block) throw new Error('UNLOCKABLE_IDS = Set.of(...) not found in BunnyItems.java')
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
}

describe('bunny catalog: Java sync', () => {
  if (javaSource === undefined)
    console.warn('Skipping catalog sync test: backend/src/main/java/com/bloomly/web/BunnyItems.java is not present.')

  it.skipIf(javaSource === undefined)(
    'BunnyItems.UNLOCKABLE_IDS equals the frontend UNLOCKABLE_IDS (skipped when the backend folder is absent) (13.3)',
    () => {
      const ids = javaUnlockableIds(javaSource!)
      expect(new Set(ids).size).toBe(ids.length)
      expect(new Set(ids)).toEqual(new Set(UNLOCKABLE_IDS))
    },
  )
})

describe('Property 3: Selection resolution falls back to defaults', () => {
  // Feature: bunny-character, Property 3: Selection resolution falls back to defaults
  // **Validates: Requirements 1.10, 8.3**

  const categoryArb = fc.constantFrom(...CATEGORIES)
  // Raw profile values: catalog values of any category, unknown strings, and non-strings.
  const rawArb: fc.Arbitrary<unknown> = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom(...ITEM_CATALOG.map((i) => i.value)) },
    { weight: 2, arbitrary: fc.string() },
    { weight: 1, arbitrary: fc.constantFrom('', ' none', 'Garden', 'hat:party hat', 'tuxedo', '__proto__') },
    {
      weight: 2,
      arbitrary: fc.oneof(
        fc.constant(undefined),
        fc.constant(null),
        fc.integer(),
        fc.double(),
        fc.boolean(),
        fc.array(fc.string(), { maxLength: 3 }),
        fc.object({ maxDepth: 1 }),
      ),
    },
  )
  // Unlocked_List: a subset of the Unlockable_Item ids plus junk entries, shuffled.
  const unlockedArb = fc
    .tuple(
      fc.subarray([...UNLOCKABLE_IDS]),
      fc.array(
        fc.oneof(
          fc.string(),
          fc.constantFrom(...ITEM_CATALOG.map((i) => i.value)),
          fc.constantFrom(...ITEM_CATALOG.filter((i) => !i.unlock).map((i) => i.id)),
          fc.constantFrom('hat:tuxedo', 'hat:', 'party hat'),
        ),
        { maxLength: 4 },
      ),
    )
    .chain(([ids, junk]) => fc.shuffledSubarray([...ids, ...junk], { minLength: ids.length + junk.length }))

  /** Oracle written from the property: raw is a value of category c that the user may select. */
  const allowed = (c: ItemCategory, raw: unknown, unlocked: readonly string[]): boolean =>
    ITEM_CATALOG.some((i) => i.category === c && i.value === raw && (!i.unlock || unlocked.includes(i.id)))

  it('returns raw exactly when it is a selectable value of the category, otherwise the default', () => {
    fc.assert(
      fc.property(categoryArb, rawArb, unlockedArb, (c, raw, unlocked) => {
        const result = resolveSelection(c, raw, unlocked)
        // Always a value of this category the user may select.
        expect(allowed(c, result, unlocked)).toBe(true)
        if (allowed(c, raw, unlocked)) expect(result).toBe(raw)
        else expect(result).toBe(CATEGORY_DEFAULT[c])
      }),
      { numRuns: 300 },
    )
  })

  it('resolveLook resolves each category the same way', () => {
    const lookArb = fc.record({
      outfit: rawArb,
      bow: rawArb,
      hat: rawArb,
      accessory: rawArb,
      background: rawArb,
    })
    fc.assert(
      fc.property(lookArb, unlockedArb, (raws, unlocked) => {
        const profile = {
          bunnyOutfit: raws.outfit,
          bunnyBow: raws.bow,
          bunnyHat: raws.hat,
          bunnyAccessory: raws.accessory,
          bunnyBackground: raws.background,
          bunnyUnlocked: unlocked,
        } as unknown as Parameters<typeof resolveLook>[0]
        const look = resolveLook(profile)
        for (const c of CATEGORIES) {
          expect(look[c]).toBe(resolveSelection(c, raws[c], unlocked))
          expect(allowed(c, look[c], unlocked)).toBe(true)
        }
      }),
      { numRuns: 200 },
    )
  })
})

describe('Property 13: parseProfile drops wrong types for bunny keys', () => {
  // Feature: bunny-character, Property 13: parseProfile drops wrong types for bunny keys
  // **Validates: Requirements 13.2**

  const STRING_KEYS = ['bunnyName', 'bunnyOutfit', 'bunnyAccessory', 'bunnyBackground', 'bunnyBow', 'bunnyHat'] as const
  const COUNT_KEYS = ['bunnyActiveDays', 'bunnyWaterGoalDays', 'bunnyMealsLogged', 'bunnyPeriodDaysLogged'] as const
  const DATE_KEYS = ['bunnyLastActiveDay', 'bunnyCountedThrough'] as const
  const ALL_KEYS = [...STRING_KEYS, 'bunnyUnlocked', ...COUNT_KEYS, ...DATE_KEYS] as const

  const isoArb = fc
    .tuple(fc.integer({ min: 1900, max: 2100 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
    .map(([y, m, d]) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)

  // Arbitrary JSON-like values, biased toward the shapes the bunny keys expect.
  const jsonArb: fc.Arbitrary<unknown> = fc.oneof(
    fc.string(),
    fc.constantFrom('', ' ', '\t\n', 'party hat', 'hat:party hat', '2024-01-05', '2024-1-5', '05/01/2024'),
    isoArb,
    fc.integer({ min: -10, max: 200_000 }),
    fc.constantFrom(0, 100_000, 100_001, -1, 1.5, -0.5, 1e20, -1e20, Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER),
    fc.double(),
    fc.boolean(),
    fc.constant(null),
    fc.array(fc.oneof(fc.string(), fc.constantFrom('', '  ', 'hat:party hat'), fc.integer(), fc.boolean(), fc.constant(null)), {
      maxLength: 6,
    }),
    fc.object({ maxDepth: 1 }),
  )

  // Each bunny key is either absent or holds an arbitrary JSON value; other keys may be present too.
  const profileArb = fc
    .tuple(
      fc.record(Object.fromEntries(ALL_KEYS.map((k) => [k, jsonArb])) as Record<(typeof ALL_KEYS)[number], fc.Arbitrary<unknown>>, {
        requiredKeys: [],
      }),
      fc.record({ goals: jsonArb, age: jsonArb }, { requiredKeys: [] }),
    )
    .map(([bunny, other]) => ({ ...other, ...bunny }) as Record<string, unknown>)

  const nonObjectArb: fc.Arbitrary<unknown> = fc.oneof(
    fc.constant(undefined),
    fc.constant(null),
    fc.string(),
    fc.double(),
    fc.integer(),
    fc.boolean(),
    fc.array(jsonArb, { maxLength: 4 }),
  )

  const isNonBlank = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
  const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000
  const isIso = (v: unknown): v is string => typeof v === 'string' && ISO_DATE.test(v)

  it('returns each bunny key with the right type and range, or undefined, and keeps valid values', () => {
    fc.assert(
      fc.property(profileArb, (raw) => {
        const p = parseProfile(raw) as unknown as Record<string, unknown>

        for (const k of STRING_KEYS) {
          const out = p[k]
          expect(out === undefined || isNonBlank(out), k).toBe(true)
          if (isNonBlank(raw[k])) expect(out, k).toBe(raw[k])
          else expect(out, k).toBeUndefined()
        }

        const unlocked = p.bunnyUnlocked
        if (Array.isArray(raw.bunnyUnlocked)) {
          expect(unlocked).toEqual(raw.bunnyUnlocked.filter(isNonBlank))
          expect((unlocked as unknown[]).every(isNonBlank)).toBe(true)
        } else {
          expect(unlocked).toBeUndefined()
        }

        for (const k of COUNT_KEYS) {
          const out = p[k]
          expect(out === undefined || isCount(out), k).toBe(true)
          if (isCount(raw[k])) expect(out, k).toBe(raw[k])
          else expect(out, k).toBeUndefined()
        }

        for (const k of DATE_KEYS) {
          const out = p[k]
          expect(out === undefined || isIso(out), k).toBe(true)
          if (isIso(raw[k])) expect(out, k).toBe(raw[k])
          else expect(out, k).toBeUndefined()
        }
      }),
      { numRuns: 300 },
    )
  })

  it('never throws and returns no bunny keys for a raw value that is not an object', () => {
    fc.assert(
      fc.property(nonObjectArb, (raw) => {
        const p = parseProfile(raw) as unknown as Record<string, unknown>
        expect(p.goals).toEqual([])
        for (const k of ALL_KEYS) expect(p[k], k).toBeUndefined()
      }),
      { numRuns: 100 },
    )
  })
})

describe('bunny catalog: item layers', () => {
  // Requirements 1.8, 1.9, 9.4
  const isNone = (value: string) => value === 'none'
  const drawn = ITEM_CATALOG.filter((i) => !isNone(i.value))

  const inside = (b: ItemBounds, area: ItemBounds) =>
    b.x >= area.x && b.y >= area.y && b.x + b.w <= area.x + area.w && b.y + b.h <= area.y + area.h

  it('has a layer for exactly the non-none catalog items', () => {
    expect(new Set(Object.keys(ITEM_LAYERS))).toEqual(new Set(drawn.map((i) => i.id)))
    for (const i of ITEM_CATALOG.filter((i) => isNone(i.value))) expect(itemLayer(i.id), i.id).toBeUndefined()
  })

  it('gives every catalog item a label and a swatch (9.4)', () => {
    for (const item of ITEM_CATALOG) {
      expect(item.label.trim(), item.id).not.toBe('')
      const { container, unmount } = render(createElement(ItemSwatch, { id: item.id }))
      const svg = container.querySelector('svg')
      expect(svg, item.id).not.toBeNull()
      expect(svg!.getAttribute('data-swatch'), item.id).toBe(isNone(item.value) ? 'none' : item.id)
      if (!isNone(item.value)) expect(svg!.querySelector(`[data-item="${item.id}"]`), item.id).not.toBeNull()
      unmount()
    }
  })

  it('keeps every item layer bounds inside the safe area, or the viewBox for backgrounds (1.9)', () => {
    for (const item of drawn) {
      const def = ITEM_LAYERS[item.id]
      const area = item.category === 'background' ? BACKGROUND_AREA : SAFE_AREA
      expect(def.group === 'background', item.id).toBe(item.category === 'background')
      expect(inside(def.bounds, area), `${item.id} ${JSON.stringify(def.bounds)}`).toBe(true)
    }
  })

  it('renders each non-none item as its [data-item=id] layer (1.8)', () => {
    for (const item of drawn) {
      const { Layer } = ITEM_LAYERS[item.id]
      const { container, unmount } = render(
        createElement('svg', { viewBox: '0 0 240 240' }, createElement(Layer, { idPrefix: 't' })),
      )
      const layers = container.querySelectorAll(`[data-item="${item.id}"]`)
      expect(layers, item.id).toHaveLength(1)
      expect(layers[0].childElementCount, item.id).toBeGreaterThan(0)
      unmount()
    }
  })

  /** Looks that together wear every non-none item, one item per category in each look. */
  function coveringLooks(): BunnyLook[] {
    const values = Object.fromEntries(
      CATEGORIES.map((c) => [c, drawn.filter((i) => i.category === c).map((i) => i.value)]),
    ) as Record<ItemCategory, string[]>
    const n = Math.max(...CATEGORIES.map((c) => values[c].length))
    return Array.from({ length: n }, (_, k) => {
      const look = { ...CATEGORY_DEFAULT } as BunnyLook
      for (const c of CATEGORIES) look[c] = values[c][k % values[c].length]
      return look
    })
  }

  it('draws the layer of every chosen non-none item in BunnyFigure, across looks that wear every item (1.8, 1.9)', () => {
    const looks: BunnyLook[] = [{ ...CATEGORY_DEFAULT }, ...coveringLooks()]
    const seen = new Set<string>()
    for (const look of looks) {
      const { container, unmount } = render(createElement(BunnyFigure, { state: 'happy', look, label: 'Bloom' }))
      const chosen = CATEGORIES.filter((c) => !isNone(look[c])).map((c) => itemId(c, look[c]))
      const rendered = [...container.querySelectorAll('[data-item]')].map((el) => el.getAttribute('data-item'))
      expect(new Set(rendered), JSON.stringify(look)).toEqual(new Set(chosen))
      for (const id of chosen) {
        const layer = container.querySelectorAll(`[data-layer="${ITEM_LAYERS[id].group}"] [data-item="${id}"]`)
        expect(layer, id).toHaveLength(1)
        seen.add(id)
      }
      unmount()
    }
    expect(seen).toEqual(new Set(drawn.map((i) => i.id)))
  })
})
