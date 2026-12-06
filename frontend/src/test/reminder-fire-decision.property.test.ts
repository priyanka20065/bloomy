// Feature: phase-10-polish-release, Property 4: Delivery happens only inside the Fire_Window with all gates on, once per tab
// **Validates: Requirements 4.7, 6.1, 6.3, 6.4, 6.6, 7.5**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { reminderKey, TARGET_ROUTE, type ReminderType } from '../lib/reminders/copy'
import type { ReminderOccurrence } from '../lib/reminders/occurrences'
import { normalizePrefs } from '../lib/reminders/prefs'
import { FIRE_WINDOW_MS, fireDecision, type DeliveryGate, type FireDecision, type PermissionState } from '../lib/reminders/scheduler'

const RUNS = { numRuns: 300 }
const MIN = 60 * 1000
const HOUR = 60 * MIN
/** Oracle copy of the Fire_Window length: 5 minutes after due, both ends inclusive. */
const WINDOW = 5 * MIN

// Independent oracle data (not imported from src/lib).
const TYPES: readonly ReminderType[] = ['appointments', 'medicines', 'planner', 'water', 'bedtime', 'habits']
const SWITCH_OF: Record<ReminderType, string> = {
  appointments: 'appointments',
  medicines: 'medicines',
  planner: 'planner',
  water: 'water',
  bedtime: 'sleep',
  habits: 'habits',
}
const SWITCH_KEYS = ['appointments', 'medicines', 'planner', 'water', 'sleep', 'habits', 'meals', 'mood'] as const
const VALID_TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const oracleMinutes = (v: unknown): number | undefined =>
  typeof v === 'string' && VALID_TIME.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : undefined

/** Quiet_Hours [start, end) in device local time, wrapping past midnight; undefined/invalid/equal bounds mean none. */
function oracleQuiet(now: Date, start: unknown, end: unknown): boolean {
  const s = oracleMinutes(start)
  const e = oracleMinutes(end)
  if (s === undefined || e === undefined || s === e) return false
  const t = now.getHours() * 60 + now.getMinutes()
  return s < e ? t >= s && t < e : t >= s || t < e
}

interface Raw {
  switches: Record<string, unknown>
  quietStart: unknown
  quietEnd: unknown
}

/** The documented order: handled → gate → not-due → late → quiet → show. */
function oracle(key: string, type: ReminderType, due: number, now: Date, gate: DeliveryGate, raw: Raw, handled: ReadonlySet<string>): FireDecision {
  if (handled.has(key)) return 'skip-handled'
  if (gate.permission !== 'granted' || gate.deviceOn !== true || raw.switches[SWITCH_OF[type]] !== true) return 'skip-gate'
  const t = now.getTime()
  if (t < due) return 'not-due'
  if (t > due + WINDOW) return 'skip-late'
  if (oracleQuiet(now, raw.quietStart, raw.quietEnd)) return 'skip-quiet'
  return 'show'
}

const pad = (n: number) => String(n).padStart(2, '0')
const fmt = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
const mod = (n: number) => ((n % 1440) + 1440) % 1440

interface Occ {
  o: ReminderOccurrence
  due: number
  minuteOfDay: number
}

/** Builds the occurrence and its due instant with local constructors; `null` for DST-nonexistent local times. */
function build(type: ReminderType, source: string, y: number, m: number, d: number, h: number, mi: number): Occ | null {
  const at = new Date(y, m - 1, d, h, mi)
  if (at.getHours() !== h || at.getMinutes() !== mi || at.getDate() !== d) return null
  const day = `${y}-${pad(m)}-${pad(d)}`
  const time = `${pad(h)}:${pad(mi)}`
  return {
    o: { type, day, time, key: reminderKey(type, source, day, time), route: TARGET_ROUTE[type] },
    due: at.getTime(),
    minuteOfDay: h * 60 + mi,
  }
}

const occArb = fc.record({
  type: fc.constantFrom(...TYPES),
  source: fc.constantFrom('a1', 'b2', 'profile', 'week-1', 'h-9'),
  y: fc.integer({ min: 2020, max: 2032 }),
  m: fc.integer({ min: 1, max: 12 }),
  d: fc.integer({ min: 1, max: 28 }),
  h: fc.integer({ min: 0, max: 23 }),
  mi: fc.integer({ min: 0, max: 59 }),
})

/** Offsets from due in ms, −2 h … +2 h, with the window edges and their neighbours weighted in. */
const offsetArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: -2 * HOUR, max: 2 * HOUR }) },
  { weight: 3, arbitrary: fc.integer({ min: -MIN, max: WINDOW + MIN }) },
  { weight: 2, arbitrary: fc.constantFrom(-2 * HOUR, -1, 0, 1, WINDOW - 1, WINDOW, WINDOW + 1, 2 * HOUR) },
)

const gateArb: fc.Arbitrary<DeliveryGate> = fc.record({
  permission: fc.oneof(
    { weight: 3, arbitrary: fc.constant<PermissionState>('granted') },
    { weight: 1, arbitrary: fc.constantFrom<PermissionState>('denied', 'default', 'unsupported') },
  ),
  deviceOn: fc.oneof({ weight: 3, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
})

const switchValue = fc.oneof(
  { weight: 4, arbitrary: fc.constant(true) },
  { weight: 2, arbitrary: fc.constant(false) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(undefined, 'true', 1, null) },
)
const switchesArb = fc
  .tuple(...SWITCH_KEYS.map(() => switchValue))
  .map((vals) => {
    const out: Record<string, unknown> = {}
    SWITCH_KEYS.forEach((k, i) => {
      if (vals[i] !== undefined) out[k] = vals[i]
    })
    return out
  })

/** Quiet bounds: none, invalid, fully random (incl. wrapping), or within ±15 min of the due minute. */
type QuietSpec =
  | { kind: 'none' }
  | { kind: 'invalid'; s: string; e: string }
  | { kind: 'abs'; s: number; e: number }
  | { kind: 'rel'; ds: number; de: number }
const quietArb: fc.Arbitrary<QuietSpec> = fc.oneof(
  fc.constant<QuietSpec>({ kind: 'none' }),
  fc.record({ kind: fc.constant('invalid' as const), s: fc.constantFrom('24:00', '7:30', ''), e: fc.constantFrom('06:00', '25:00') }),
  fc.record({ kind: fc.constant('abs' as const), s: fc.integer({ min: 0, max: 1439 }), e: fc.integer({ min: 0, max: 1439 }) }),
  fc.record({ kind: fc.constant('rel' as const), ds: fc.integer({ min: -15, max: 15 }), de: fc.integer({ min: -15, max: 15 }) }),
)

function quietBounds(q: QuietSpec, dueMinute: number): { quietStart?: string; quietEnd?: string } {
  switch (q.kind) {
    case 'none':
      return {}
    case 'invalid':
      return { quietStart: q.s, quietEnd: q.e }
    case 'abs':
      return { quietStart: fmt(q.s), quietEnd: fmt(q.e) }
    case 'rel':
      return { quietStart: fmt(mod(dueMinute + q.ds)), quietEnd: fmt(mod(dueMinute + q.de)) }
  }
}

function rawPrefs(switches: Record<string, unknown>, q: QuietSpec, dueMinute: number): Raw {
  const { quietStart, quietEnd } = quietBounds(q, dueMinute)
  return { switches, quietStart, quietEnd }
}

const toPrefsInput = (raw: Raw) => ({
  ...raw.switches,
  ...(raw.quietStart !== undefined ? { quietStart: raw.quietStart } : {}),
  ...(raw.quietEnd !== undefined ? { quietEnd: raw.quietEnd } : {}),
})

describe('Property 4: Delivery happens only inside the Fire_Window with all gates on, once per tab', () => {
  it('fireDecision matches the oracle, including the reason order', () => {
    expect(FIRE_WINDOW_MS).toBe(WINDOW)
    fc.assert(
      fc.property(
        occArb,
        offsetArb,
        gateArb,
        switchesArb,
        quietArb,
        fc.boolean(),
        fc.subarray(['bloomly-reminder:water:x:2020-01-01:08:00', 'other-key', 'bloomly-reminder:habits:h-9:2031-05-05:07:00']),
        (spec, offset, gate, switches, q, keyHandled, others) => {
          const built = build(spec.type, spec.source, spec.y, spec.m, spec.d, spec.h, spec.mi)
          fc.pre(built !== null)
          const { o, due, minuteOfDay } = built as Occ
          const now = new Date(due + offset)
          const raw = rawPrefs(switches, q, minuteOfDay)
          const prefs = normalizePrefs(toPrefsInput(raw))
          const handled = new Set<string>(keyHandled ? [...others, o.key] : others.filter((k) => k !== o.key))

          const expected = oracle(o.key, o.type, due, now, gate, raw, handled)
          expect(fireDecision(o, now, gate, prefs, handled)).toBe(expected)
        },
      ),
      RUNS,
    )
  })

  it('a simulated tab loop over 10 minutes shows each key at most once, then only skip-handled', () => {
    // Extra occurrences due within a few minutes of the anchor, so several windows overlap the span.
    const extraArb = fc.array(
      fc.record({
        type: fc.constantFrom(...TYPES),
        source: fc.constantFrom('a1', 'b2', 'profile', 'week-1', 'h-9'),
        dMin: fc.integer({ min: -6, max: 12 }),
      }),
      { maxLength: 3 },
    )
    fc.assert(
      fc.property(
        occArb,
        extraArb,
        fc.integer({ min: -10 * MIN, max: 5 * MIN }),
        fc.array(fc.integer({ min: 0, max: 10 * MIN }), { minLength: 5, maxLength: 60 }),
        gateArb,
        switchesArb,
        quietArb,
        (spec, extras, startOffset, rawChecks, gate, switches, q) => {
          const first = build(spec.type, spec.source, spec.y, spec.m, spec.d, spec.h, spec.mi)
          fc.pre(first !== null)
          const anchor = first as Occ
          const occs = extras.map((x) => {
            const at = new Date(spec.y, spec.m - 1, spec.d, spec.h, spec.mi + x.dMin)
            return build(x.type, x.source, at.getFullYear(), at.getMonth() + 1, at.getDate(), at.getHours(), at.getMinutes())
          })
          fc.pre(occs.every((x) => x !== null))
          const list = [anchor, ...(occs as Occ[])]
          fc.pre(new Set(list.map((x) => x.o.key)).size === list.length)
          const raw = rawPrefs(switches, q, anchor.minuteOfDay)
          const prefs = normalizePrefs(toPrefsInput(raw))
          // Check times anchored on the first occurrence's due, sorted, with both span edges included.
          const checks = [0, 10 * MIN, ...rawChecks].sort((a, b) => a - b).map((c) => anchor.due + startOffset + c)

          const handled = new Set<string>()
          const shows = new Map<string, number>()
          for (const t of checks) {
            const now = new Date(t)
            for (const { o, due } of list) {
              const before = handled.has(o.key)
              const decision = fireDecision(o, now, gate, prefs, handled)
              expect(decision).toBe(oracle(o.key, o.type, due, now, gate, raw, handled))
              if (before) expect(decision).toBe('skip-handled')
              if (decision === 'show') {
                shows.set(o.key, (shows.get(o.key) ?? 0) + 1)
                handled.add(o.key)
              }
            }
          }
          for (const n of shows.values()) expect(n).toBeLessThanOrEqual(1)

          // With every gate on and no Quiet_Hours, a check inside the window delivers exactly once.
          if (gate.permission === 'granted' && gate.deviceOn && oracleMinutes(raw.quietStart) === undefined) {
            for (const { o, due } of list) {
              const inWindow = checks.some((t) => t >= due && t <= due + WINDOW)
              if (inWindow && raw.switches[SWITCH_OF[o.type]] === true) expect(shows.get(o.key)).toBe(1)
            }
          }
        },
      ),
      RUNS,
    )
  })
})
