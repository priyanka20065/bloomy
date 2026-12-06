import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  BUNNY_NAME_EMPTY_ERROR,
  BUNNY_NAME_MAX,
  BUNNY_NAME_TOO_LONG_ERROR,
  validateBunnyName,
} from '../lib/bunny/name'
import { draftFromProfile, validateStep } from '../lib/onboarding'

/** Characters `String.prototype.trim` strips, so padding and whitespace-only cases are common. */
const WHITESPACE = [' ', '\t', '\n', '\r', '\u00a0', '\u2003', '\u3000', '\ufeff']
const ws = fc.stringOf(fc.constantFrom(...WHITESPACE), { maxLength: 6 })

/** Any string, biased towards the interesting regions: whitespace-only, padded, unicode, near 30. */
const anyName = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.string({ unit: 'binary', maxLength: 40 }),
  ws,
  fc.tuple(ws, fc.string({ unit: 'grapheme', maxLength: 35 }), ws).map(([a, b, c]) => a + b + c),
  fc
    .tuple(ws, fc.stringOf(fc.constantFrom('a', 'é', 'ß', '🐰', 'x y'), { minLength: 25, maxLength: 40 }), ws)
    .map(([a, b, c]) => a + b + c),
)

describe('validateBunnyName', () => {
  // Feature: bunny-character, Property 8: Bunny name validation
  // **Validates: Requirements 9.10, 9.11**
  it('accepts exactly a trimmed length of 1..30 and saves the trimmed name', () => {
    fc.assert(
      fc.property(anyName, (raw) => {
        const trimmed = raw.trim()
        const r = validateBunnyName(raw)
        expect(r.ok).toBe(trimmed.length >= 1 && trimmed.length <= BUNNY_NAME_MAX)
        if (r.ok) {
          expect(r.name).toBe(trimmed)
          // Idempotent: the saved name validates to itself.
          expect(validateBunnyName(r.name)).toEqual({ ok: true, name: r.name })
        } else {
          expect(r.error.length).toBeGreaterThan(0)
          expect(r.error).toBe(trimmed.length === 0 ? BUNNY_NAME_EMPTY_ERROR : BUNNY_NAME_TOO_LONG_ERROR)
        }
        // Deterministic.
        expect(validateBunnyName(raw)).toEqual(r)
      }),
      { numRuns: 300 },
    )
  })

  it('onboarding step 2 reports the same error for the same input', () => {
    const base = draftFromProfile({ goals: [] })
    fc.assert(
      fc.property(anyName, (raw) => {
        const r = validateBunnyName(raw)
        expect(validateStep(2, { ...base, bunnyName: raw }).bunnyName).toBe(r.ok ? undefined : r.error)
      }),
      { numRuns: 100 },
    )
  })

  it('handles the boundary and padding examples', () => {
    expect(validateBunnyName('a'.repeat(30))).toEqual({ ok: true, name: 'a'.repeat(30) })
    expect(validateBunnyName('a'.repeat(31))).toEqual({ ok: false, error: BUNNY_NAME_TOO_LONG_ERROR })
    expect(validateBunnyName(`  ${'a'.repeat(30)}  `)).toEqual({ ok: true, name: 'a'.repeat(30) })
    expect(validateBunnyName('  Bloom  ')).toEqual({ ok: true, name: 'Bloom' })
    expect(validateBunnyName('')).toEqual({ ok: false, error: BUNNY_NAME_EMPTY_ERROR })
    expect(validateBunnyName(' \t\n ')).toEqual({ ok: false, error: BUNNY_NAME_EMPTY_ERROR })
  })
})
