import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { MOTION, TAP_STATES, blinkPeriodMs, createTapGate, pickTapState } from '../lib/bunny/motion'

const TAP_WINDOW_MS = 600

describe('Property 11: tap gate and tap states', () => {
  // Gaps between activations, biased toward the 600 ms boundary.
  const gap = fc.oneof(
    fc.constantFrom(1, TAP_WINDOW_MS - 1, TAP_WINDOW_MS, TAP_WINDOW_MS + 1),
    fc.integer({ min: 1, max: 2000 }),
    fc.double({ min: 0.001, max: 1500, noNaN: true, noDefaultInfinity: true }),
  )

  /** Strictly increasing timestamps: a start time plus positive gaps. */
  const timestamps = fc
    .tuple(fc.integer({ min: 0, max: 1_000_000 }), fc.array(gap, { minLength: 1, maxLength: 40 }))
    .map(([start, gaps]) => {
      const out = [start]
      for (const g of gaps) out.push(out[out.length - 1] + g)
      return out
    })

  it('accepts the first activation and later ones exactly when 600 ms passed since the last accepted one', () => {
    // **Validates: Requirements 7.6, 7.7**
    fc.assert(
      fc.property(timestamps, (times) => {
        const gate = createTapGate(TAP_WINDOW_MS)
        let lastAccepted: number | null = null
        times.forEach((t, i) => {
          const expected = lastAccepted === null || t - lastAccepted >= TAP_WINDOW_MS
          expect(gate.accept(t), `activation ${i} at ${t}`).toBe(expected)
          if (i === 0) expect(expected).toBe(true)
          if (expected) lastAccepted = t
        })
      }),
      { numRuns: 200 },
    )
  })

  it('picks one of happy, excited, curious or celebrating for any rng output in [0, 1)', () => {
    // **Validates: Requirements 7.6, 7.7**
    expect([...TAP_STATES].sort()).toEqual(['celebrating', 'curious', 'excited', 'happy'])
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (r) => {
        expect(TAP_STATES).toContain(pickTapState(() => r))
      }),
      { numRuns: 200 },
    )
  })
})

describe('Property 12: blink period stays in range', () => {
  // Rng outputs: the normal [0, 1) range plus edge and out-of-contract values.
  const rngOutput = fc.oneof(
    fc.constantFrom(0, 1 - Number.EPSILON, 1, -1, -0.5, 1.5, 2, Number.NaN, Infinity, -Infinity),
    fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
    fc.double(),
  )

  it('keeps both blink bounds within 2000..6000 ms', () => {
    // **Validates: Requirements 3.2**
    expect(MOTION.blinkMinMs).toBeGreaterThanOrEqual(2000)
    expect(MOTION.blinkMaxMs).toBeLessThanOrEqual(6000)
    expect(MOTION.blinkMinMs).toBeLessThanOrEqual(MOTION.blinkMaxMs)
  })

  it('returns a whole number of ms in [blinkMinMs, blinkMaxMs] for any rng output', () => {
    // **Validates: Requirements 3.2**
    fc.assert(
      fc.property(rngOutput, (r) => {
        const ms = blinkPeriodMs(() => r)
        expect(Number.isInteger(ms), `rng ${r} gave ${ms}`).toBe(true)
        expect(ms).toBeGreaterThanOrEqual(MOTION.blinkMinMs)
        expect(ms).toBeLessThanOrEqual(MOTION.blinkMaxMs)
      }),
      { numRuns: 200 },
    )
  })
})
