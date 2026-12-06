// Feature: phase-10-polish-release, Property 1: Preference normalization is total and default-preserving
// **Validates: Requirements 2.1, 2.2, 2.3**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { NOTIFICATION_KEYS } from '../lib/profile'
import { normalizePrefs, REMINDER_KEYS } from '../lib/reminders/prefs'

const RUNS = { numRuns: 200 }

// Independent oracle: Local_Time is HH:mm from 00:00 to 23:59 (not imported from src/lib).
const VALID_TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const DEFAULT_TIME = '08:00'
const BOOL_KEYS = [...NOTIFICATION_KEYS, ...REMINDER_KEYS] as const
const TIME_KEYS = ['plannerTime', 'quietStart', 'quietEnd'] as const
const KNOWN = new Set<string>([...BOOL_KEYS, ...TIME_KEYS, 'hidePreviews'])

const isPlainObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isTime = (v: unknown): v is string => typeof v === 'string' && VALID_TIME.test(v)

const pad = (n: number) => String(n).padStart(2, '0')
const validTime = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`)
const nearMissTime = fc.constantFrom('24:00', '7:30', '07:60', '0730', '07:30:00', ' 07:30', '07:30\n', '', '23:5', '-1:00', 'morning')
const timeValue = fc.oneof(validTime, nearMissTime, fc.string(), fc.jsonValue())
const boolValue = fc.oneof(fc.boolean(), fc.constantFrom('true', 'false', 0, 1, null), fc.jsonValue())

/** Objects mixing valid and invalid values for every known key, plus unknown keys. */
const mixedPrefs = fc
  .tuple(
    fc.record(
      {
        ...Object.fromEntries(BOOL_KEYS.map((k) => [k, boolValue])),
        hidePreviews: boolValue,
        plannerTime: timeValue,
        quietStart: timeValue,
        quietEnd: timeValue,
      } as Record<string, fc.Arbitrary<unknown>>,
      { requiredKeys: [] },
    ),
    fc.dictionary(
      fc.string().filter((k) => !KNOWN.has(k)),
      fc.jsonValue(),
      { maxKeys: 4 },
    ),
  )
  .map(([known, unknown]) => ({ ...unknown, ...known }) as Record<string, unknown>)

const input = fc.oneof(fc.jsonValue(), fc.anything(), mixedPrefs)

describe('Property 1: preference normalization is total and default-preserving', () => {
  it('returns complete, correctly typed prefs that follow the input or the defaults', () => {
    fc.assert(
      fc.property(input, (raw) => {
        const snapshot = structuredClone(raw)
        let out!: Record<string, unknown>
        expect(() => {
          out = normalizePrefs(raw) as unknown as Record<string, unknown>
        }).not.toThrow()
        const src = isPlainObj(raw) ? raw : {}

        for (const k of BOOL_KEYS) {
          expect(typeof out[k]).toBe('boolean')
          expect(out[k]).toBe(typeof src[k] === 'boolean' ? src[k] : false)
        }
        expect(out.hidePreviews).toBe(src.hidePreviews === false ? false : true)
        expect(out.plannerTime).toBe(isTime(src.plannerTime) ? src.plannerTime : DEFAULT_TIME)
        expect(VALID_TIME.test(out.plannerTime as string)).toBe(true)
        for (const k of ['quietStart', 'quietEnd'] as const) {
          const hasOwn = Object.prototype.hasOwnProperty.call(out, k)
          expect(hasOwn).toBe(isTime(src[k]))
          if (hasOwn) expect(out[k]).toBe(src[k])
        }

        // Unknown keys survive by value; nothing else is invented.
        const unknownKeys = Object.keys(src).filter((k) => !KNOWN.has(k))
        for (const k of unknownKeys) {
          expect(Object.prototype.hasOwnProperty.call(out, k)).toBe(true)
          expect(out[k]).toBe(src[k])
        }
        const expectedKeys = new Set<string>([...BOOL_KEYS, 'hidePreviews', 'plannerTime', ...unknownKeys])
        if (isTime(src.quietStart)) expectedKeys.add('quietStart')
        if (isTime(src.quietEnd)) expectedKeys.add('quietEnd')
        expect(new Set(Object.keys(out))).toEqual(expectedKeys)

        // Idempotent and non-mutating.
        expect(normalizePrefs(out)).toStrictEqual(out)
        expect(raw).toStrictEqual(snapshot)
      }),
      RUNS,
    )
  })
})
