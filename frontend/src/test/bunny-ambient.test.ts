import { act, render } from '@testing-library/react'
import fc from 'fast-check'
import { createElement } from 'react'
import { afterEach, beforeEach, vi } from 'vitest'
import { BunnyCharacter } from '../components/bunny/BunnyCharacter'
import { BunnyRuntime } from '../components/bunny/BunnyRuntime'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { deriveAmbient, isLateNight, MINUTE_MS } from '../lib/bunny/ambient'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { cycleInfo, type CycleInput } from '../lib/cycle'
import { toISO } from '../lib/dates'

/** Cycle starting 2025-03-01: 28-day cycle, 5-day period, ovulation around day 14. */
const INPUT: CycleInput = { lastPeriodStart: '2025-03-01', cycleLength: 28, periodLength: 5 }
/** Local date-time in March 2025 (month index 2). */
const at = (day: number, h: number, min = 0) => new Date(2025, 2, day, h, min)
const MENSTRUAL_DAY = 3
const FOLLICULAR_DAY = 8

describe('Ambient_State rules', () => {
  it('uses dates that the cycle estimate places in and out of the menstrual phase', () => {
    for (const [h, min] of [[0, 0], [4, 59], [12, 0], [23, 59]]) {
      expect(cycleInfo(INPUT, at(MENSTRUAL_DAY, h, min)).phase).toBe('menstrual')
      expect(cycleInfo(INPUT, at(FOLLICULAR_DAY, h, min)).phase).not.toBe('menstrual')
    }
  })

  it('gives periodSupport on a menstrual day with cycle data, even late at night', () => {
    const cycle = { hasData: true, input: INPUT }
    expect(deriveAmbient(at(MENSTRUAL_DAY, 23), cycle)).toBe('periodSupport')
    expect(deriveAmbient(at(MENSTRUAL_DAY, 4, 59), cycle)).toBe('periodSupport')
    expect(deriveAmbient(at(MENSTRUAL_DAY, 12), cycle)).toBe('periodSupport')
  })

  it('ignores the menstrual phase when the user has no saved cycle data', () => {
    const cycle = { hasData: false, input: INPUT }
    expect(deriveAmbient(at(MENSTRUAL_DAY, 23), cycle)).toBe('sleepy')
    expect(deriveAmbient(at(MENSTRUAL_DAY, 12), cycle)).toBe('happy')
  })

  it('gives sleepy at the Late_Night edges 22:00 and 04:59', () => {
    for (const hasData of [true, false]) {
      const cycle = { hasData, input: INPUT }
      expect(deriveAmbient(at(FOLLICULAR_DAY, 22, 0), cycle)).toBe('sleepy')
      expect(deriveAmbient(at(FOLLICULAR_DAY, 4, 59), cycle)).toBe('sleepy')
    }
  })

  it('gives happy just outside Late_Night at 21:59 and 05:00', () => {
    for (const hasData of [true, false]) {
      const cycle = { hasData, input: INPUT }
      expect(deriveAmbient(at(FOLLICULAR_DAY, 21, 59), cycle)).toBe('happy')
      expect(deriveAmbient(at(FOLLICULAR_DAY, 5, 0), cycle)).toBe('happy')
    }
  })

  it('isLateNight covers 22:00 through 04:59 local time', () => {
    expect(isLateNight(at(1, 22, 0))).toBe(true)
    expect(isLateNight(at(1, 0, 0))).toBe(true)
    expect(isLateNight(at(1, 4, 59))).toBe(true)
    expect(isLateNight(at(1, 21, 59))).toBe(false)
    expect(isLateNight(at(1, 5, 0))).toBe(false)
  })
})

const DAY_MS = 86_400_000
const PHASES = ['menstrual', 'follicular', 'ovulation', 'luteal']

/** Any instant from 2000-01-01 to 2100-12-31, read in local time. */
const nowArb = fc
  .integer({ min: new Date(2000, 0, 1).getTime(), max: new Date(2100, 11, 31, 23, 59, 59).getTime() })
  .map((ms) => new Date(ms))

/** A real calendar date up to about three years before or after `now`, as YYYY-MM-DD. */
const lastPeriodStartArb = (now: Date) =>
  fc.integer({ min: -3 * 366, max: 3 * 366 }).map((offset) => toISO(new Date(now.getTime() + offset * DAY_MS)))

const caseArb = nowArb.chain((now) =>
  fc.record({
    now: fc.constant(now),
    input: fc.record({
      lastPeriodStart: lastPeriodStartArb(now),
      cycleLength: fc.integer({ min: 15, max: 60 }),
      periodLength: fc.integer({ min: 1, max: 15 }),
    }),
    hasData: fc.boolean(),
  }),
)

describe('Property 2: Ambient derivation rules', () => {
  // **Validates: Requirements 5.1, 5.2, 5.3, 5.4**
  it('gives periodSupport on menstrual days with data, else sleepy at Late_Night, else happy', () => {
    fc.assert(
      fc.property(caseArb, ({ now, input, hasData }) => {
        const info = cycleInfo(input, now)
        expect(PHASES).toContain(info.phase)
        expect(info.day).toBeGreaterThanOrEqual(1)
        expect(info.day).toBeLessThanOrEqual(input.cycleLength)

        const h = now.getHours()
        const expected =
          hasData && info.phase === 'menstrual' ? 'periodSupport' : h >= 22 || h < 5 ? 'sleepy' : 'happy'
        const result = deriveAmbient(now, { hasData, input })
        expect(result).toBe(expected)
        expect(isLateNight(now)).toBe(h >= 22 || h < 5)
        if (!hasData) expect(result).not.toBe('periodSupport')
      }),
      { numRuns: 300 },
    )
  })
})

describe('Late_Night crossing (5.5)', () => {
  const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
  // BunnyRuntime also runs the Unlock_Engine, which reads records and the profile and may write the profile.
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (method === 'GET' && url.startsWith('/api/records/')) return json([])
    if (method === 'GET' && url === '/api/me') return json(user)
    if (method === 'PATCH' && url === '/api/me/profile') {
      const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      return json({ ...user, profile: { ...user.profile, ...patch } })
    }
    throw new Error(`unexpected request ${method} ${url}`)
  })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    // 21:59:30 local time on a day with no saved cycle data, so only the time rule applies.
    vi.setSystemTime(new Date(2025, 2, 8, 21, 59, 30))
    vi.stubGlobal('fetch', fetchSpy)
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(user))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  // Requirements 5.2, 5.5, 5.6
  it('switches the shown bunny from happy to sleepy within a minute of 22:00', () => {
    const bus = createReactionBus()
    const { container, unmount } = render(
      createElement(
        AuthProvider,
        null,
        createElement(
          ToastProvider,
          null,
          createElement(
            BunnyBusProvider,
            { bus },
            createElement(BunnyRuntime),
            createElement(BunnyCharacter),
          ),
        ),
      ),
    )
    const root = container.querySelector<HTMLElement>('.bn-root')
    if (!root) throw new Error('BunnyCharacter root .bn-root not found')

    expect(root).toHaveAttribute('data-state', 'happy')
    expect(bus.getSnapshot().state).toBe('happy')

    act(() => {
      vi.advanceTimersByTime(MINUTE_MS)
    })

    expect(root).toHaveAttribute('data-state', 'sleepy')
    expect(bus.getSnapshot().state).toBe('sleepy')
    // The Unlock_Engine's GET/PATCH responses are still in flight; unmount now so they cannot update
    // AuthProvider outside act() once the test returns.
    unmount()
  })
})
