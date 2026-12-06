// Feature: phase-10-polish-release, Property 5: Quiet_Hours membership is correct across midnight
// **Validates: Requirements 6.5**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { inQuietHours } from '../lib/reminders/scheduler'

const RUNS = { numRuns: 200 }

// Independent oracle: a Local_Time is HH:mm from 00:00 to 23:59 (not imported from src/lib).
const VALID_TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const oracleMinutes = (v: string | undefined): number | undefined =>
  typeof v === 'string' && VALID_TIME.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : undefined

/** Quiet_Hours per the glossary: [start, end), wrapping when start > end, defined only for valid distinct bounds. */
function oracle(t: number, start?: string, end?: string): boolean {
  const s = oracleMinutes(start)
  const e = oracleMinutes(end)
  if (s === undefined || e === undefined || s === e) return false
  return s < e ? s <= t && t < e : t >= s || t < e
}

const pad = (n: number) => String(n).padStart(2, '0')
const fmt = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
const minute = fc.integer({ min: 0, max: 1439 })
const validTime = minute.map(fmt)
const invalidTime = fc.constantFrom('24:00', '7:30', '', '07:60', '0730', '07:30:00', ' 07:30', '23:5', '-1:00', 'noon')
const bound = fc.oneof(
  { weight: 6, arbitrary: validTime },
  { weight: 2, arbitrary: invalidTime },
  { weight: 1, arbitrary: fc.constant(undefined) },
)
/** A Date on an arbitrary day whose device-local time is the given minute (seconds/ms vary within it). */
const localDate = (m: number, day: number, sec: number, ms: number) =>
  new Date(2020, 0, 1 + day, Math.floor(m / 60), m % 60, sec, ms)
const dayOff = fc.integer({ min: 0, max: 3000 })
const secs = fc.integer({ min: 0, max: 59 })
const millis = fc.integer({ min: 0, max: 999 })

describe('Property 5: Quiet_Hours membership is correct across midnight', () => {
  it('matches the oracle for string and Date forms over arbitrary bounds', () => {
    fc.assert(
      fc.property(minute, bound, bound, dayOff, secs, millis, (t, start, end, d, s, ms) => {
        const date = localDate(t, d, s, ms)
        // Guard against DST gaps where the requested local time does not exist on that day.
        fc.pre(date.getHours() * 60 + date.getMinutes() === t)
        const expected = oracle(t, start, end)
        const fromString = inQuietHours(fmt(t), start, end)
        const fromDate = inQuietHours(date, start, end)
        expect(fromString).toBe(expected)
        expect(fromDate).toBe(expected)
      }),
      RUNS,
    )
  })

  it('is false whenever a bound is absent, invalid, or the bounds are equal', () => {
    const notDefined = fc.oneof(
      fc.tuple(fc.oneof(invalidTime, fc.constant(undefined)), bound),
      fc.tuple(bound, fc.oneof(invalidTime, fc.constant(undefined))),
      validTime.map((v) => [v, v] as const),
    )
    fc.assert(
      fc.property(minute, notDefined, (t, [start, end]) => {
        expect(inQuietHours(fmt(t), start, end)).toBe(false)
        expect(inQuietHours(localDate(t, 10, 0, 0), start, end)).toBe(false)
      }),
      RUNS,
    )
  })

  it('wrapping intervals (start > end) contain exactly t >= start or t < end', () => {
    const wrap = fc.tuple(minute, minute).filter(([a, b]) => a !== b).map(([a, b]) => [Math.max(a, b), Math.min(a, b)] as const)
    fc.assert(
      fc.property(minute, wrap, (t, [s, e]) => {
        expect(inQuietHours(fmt(t), fmt(s), fmt(e))).toBe(t >= s || t < e)
      }),
      RUNS,
    )
  })

  it('for valid distinct bounds every time is in exactly one of [s, e) and [e, s)', () => {
    const distinct = fc.tuple(minute, minute).filter(([a, b]) => a !== b)
    fc.assert(
      fc.property(minute, distinct, (t, [s, e]) => {
        const a = inQuietHours(fmt(t), fmt(s), fmt(e))
        const b = inQuietHours(fmt(t), fmt(e), fmt(s))
        expect(a !== b).toBe(true)
      }),
      RUNS,
    )
  })
})
