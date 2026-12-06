// Feature: phase-10-polish-release, Property 2: Saving one switch preserves every other preference
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { NOTIFICATION_KEYS } from '../lib/profile'
import { normalizePrefs, REMINDER_KEYS, withChange, type NotificationPrefs } from '../lib/reminders/prefs'

/**
 * **Validates: Requirements 2.4**
 *
 * For any normalized NotificationPrefs and any single-key change, `withChange` returns a new
 * object equal to the original on every other key (unknown keys included) and equal to the
 * change on the changed key, so a Profile_API save preserves every other preference.
 */

const RUNS = { numRuns: 200 }

const BOOL_KEYS = [...NOTIFICATION_KEYS, ...REMINDER_KEYS] as const
type Key = keyof NotificationPrefs

const pad = (n: number): string => String(n).padStart(2, '0')
const validHHMM = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`)

/** Any value a stored `notifications` key might hold: valid, wrong type, or malformed. */
const anyField = fc.oneof(fc.boolean(), validHHMM, fc.string(), fc.integer(), fc.constant(null))

const knownFields = fc.record(
  {
    ...Object.fromEntries(BOOL_KEYS.map((k) => [k, anyField])),
    plannerTime: anyField,
    quietStart: anyField,
    quietEnd: anyField,
    hidePreviews: anyField,
  },
  { requiredKeys: [] },
)

/** Unknown keys never collide with known ones (or `__proto__`) thanks to the prefix. */
const extraFields = fc.dictionary(fc.string({ maxLength: 8 }).map((s) => `extra_${s}`), fc.jsonValue(), { maxKeys: 4 })

const normalizedPrefs = fc
  .tuple(knownFields, extraFields)
  .map(([known, extra]) => normalizePrefs({ ...extra, ...known }))

type Change = { key: Key; value: NotificationPrefs[Key] }

const singleChange: fc.Arbitrary<Change> = fc.oneof(
  fc.record({ key: fc.constantFrom<Key>(...BOOL_KEYS), value: fc.boolean() }),
  fc.record({ key: fc.constant<Key>('hidePreviews'), value: fc.boolean() }),
  fc.record({ key: fc.constant<Key>('plannerTime'), value: validHHMM }),
  fc.record({
    key: fc.constantFrom<Key>('quietStart', 'quietEnd'),
    value: fc.option(validHHMM, { nil: undefined }),
  }),
)

const without = (obj: object, key: string): Record<string, unknown> => {
  const copy: Record<string, unknown> = { ...obj }
  delete copy[key]
  return copy
}

describe('Property 2: Saving one switch preserves every other preference', () => {
  it('changes only the chosen key, keeps every other key, and never mutates the input', () => {
    fc.assert(
      fc.property(normalizedPrefs, singleChange, (prefs, { key, value }) => {
        const before = structuredClone(prefs)
        const result = withChange(prefs, { [key]: value } as Partial<NotificationPrefs>)

        // A new object, input untouched.
        expect(result).not.toBe(prefs)
        expect(prefs).toStrictEqual(before)

        // The changed key carries the new value, or is gone for a cleared quiet key.
        if (value === undefined) expect(Object.prototype.hasOwnProperty.call(result, key)).toBe(false)
        else expect(result[key]).toBe(value)

        // Every other key, unknown keys included, is exactly as before.
        expect(without(result, key)).toStrictEqual(without(before, key))

        // The result is still a complete normalized prefs object.
        expect(normalizePrefs(result)).toStrictEqual(result)
      }),
      RUNS,
    )
  })
})
