import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUNNY_LINES } from '../lib/bunny/lines'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { CHECK_IN_ERRORS, useDailyCheckIn } from '../lib/hooks/useDailyCheckIn'
import { records, type RecordView } from '../lib/records'
import { MOODS, cleanWellness, type WellnessData } from '../lib/wellness'

type Row = RecordView<WellnessData>
type Body = Record<string, unknown>
interface Call { method: string; path: string; body: Body | null }

const STAMP = '2026-01-01T00:00:00.000Z'
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** In-memory `wellness_log` Record API: date-range list, clientId-idempotent create, update. */
function fakeServer(seed: Array<{ date: string; data: WellnessData; clientId?: string }> = []) {
  const calls: Call[] = []
  let n = 0
  const store: Row[] = seed.map((s) => ({
    id: `seed-${++n}`, type: 'wellness_log', clientId: s.clientId ?? `wellness_log-${s.date}`,
    date: s.date, data: structuredClone(s.data), createdAt: STAMP, updatedAt: STAMP,
  }))
  /** Statuses for the next writes; a write with a queued status fails without being stored. */
  const failures: number[] = []
  localStorage.setItem('bloomly.token', 'check-in-test-token')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(urlOf(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? null : JSON.parse(String(init.body)) as Body
    calls.push({ method, path: url.pathname, body })
    const m = /^\/api\/records\/wellness_log(?:\/([^/]+))?$/.exec(url.pathname)
    if (!m) return json({ error: 'Unexpected request' }, 404)
    if (method === 'GET') {
      const from = url.searchParams.get('from') ?? ''
      const to = url.searchParams.get('to') ?? '9999-12-31'
      return json(store.filter((r) => r.date! >= from && r.date! <= to))
    }
    const status = failures.shift()
    if (status) return json({ error: 'private detail' }, status)
    if (method === 'POST' && body) {
      const existing = store.find((r) => r.clientId === body.clientId)
      if (existing) return json(structuredClone(existing))
      const row: Row = {
        id: `new-${++n}`, type: 'wellness_log', clientId: String(body.clientId), date: body.date as string,
        data: structuredClone(body.data) as WellnessData, createdAt: STAMP, updatedAt: STAMP,
      }
      store.push(row)
      return json(structuredClone(row))
    }
    const row = store.find((r) => r.id === m[1])
    if (method !== 'PUT' || !row || !body) return json({ error: 'missing' }, 404)
    row.data = structuredClone(body.data) as WellnessData
    row.date = body.date as string
    return json(structuredClone(row))
  }))
  const writes = () => calls.filter((c) => c.method !== 'GET')
  return { store, failures, calls, writes }
}

function mount(initialDate?: string) {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  const wrapper = ({ children }: PropsWithChildren) => <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
  const view = renderHook(() => useDailyCheckIn({ initialDate }), { wrapper })
  return { ...view, react }
}
type View = ReturnType<typeof mount>

const loaded = (view: View) => waitFor(() => expect(view.result.current.loading).toBe(false))
const save = async (view: View, draft: WellnessData) => {
  let ok = false
  await act(async () => { ok = await view.result.current.save(draft) })
  return ok
}
const retry = async (view: View) => {
  let ok = false
  await act(async () => { ok = await view.result.current.retry() })
  return ok
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

const TODAY = todayISO()

describe('useDailyCheckIn', () => {
  it('loads the selected day and reports today as saved', async () => {
    const api = fakeServer([{ date: TODAY, data: { mood: 'calm', energy: 4, acne: 9 } as WellnessData }])
    const view = mount()
    await loaded(view)
    expect(view.result.current.date).toBe(TODAY)
    expect(view.result.current.value).toEqual({ mood: 'calm', energy: 4 })
    expect(view.result.current.saved).toBe(true)
    expect(view.result.current.savedToday).toBe(true)
    expect(api.calls[0].path).toBe('/api/records/wellness_log')
  })

  it('creates a new day with the per-day key and cleaned data, then updates the same record', async () => {
    const api = fakeServer()
    const view = mount()
    await loaded(view)
    expect(view.result.current.savedToday).toBe(false)
    expect(await save(view, { mood: 'happy', energy: 9, notes: '  a calm morning  ' })).toBe(true)
    expect(api.writes()).toEqual([expect.objectContaining({
      method: 'POST',
      body: { clientId: `wellness_log-${TODAY}`, date: TODAY, data: { mood: 'happy', notes: 'a calm morning' } },
    })])
    expect(view.result.current.savedToday).toBe(true)

    expect(await save(view, { ...view.result.current.value, energy: 3 })).toBe(true)
    const put = api.writes()[1]
    expect(put).toMatchObject({ method: 'PUT', path: `/api/records/wellness_log/${api.store[0].id}` })
    expect(put.body).toEqual({ date: TODAY, data: { mood: 'happy', notes: 'a calm morning', energy: 3 } })
    expect(api.store).toHaveLength(1)
  })

  it('keeps the entered values on failure and retries with the same client id', async () => {
    const api = fakeServer()
    const view = mount('2026-03-10')
    await loaded(view)
    api.failures.push(500)
    const draft = { mood: 'tired', energy: 2 }
    expect(await save(view, draft)).toBe(false)
    expect(view.result.current.saveError).toBe(CHECK_IN_ERRORS.save)
    expect(view.result.current.draft).toEqual(draft)
    expect(view.result.current.canRetry).toBe(true)
    expect(api.store).toHaveLength(0)

    expect(await retry(view)).toBe(true)
    const posts = api.writes().filter((w) => w.method === 'POST')
    expect(posts.map((w) => w.body?.clientId)).toEqual(['wellness_log-2026-03-10', 'wellness_log-2026-03-10'])
    expect(api.store).toHaveLength(1)
    expect(view.result.current.draft).toBeNull()
    expect(view.result.current.saveError).toBeNull()
    expect(view.result.current.saved).toBe(true)
  })

  it('fires one gentle reaction per success and none on failure or an empty draft', async () => {
    const api = fakeServer()
    const view = mount()
    await loaded(view)
    api.failures.push(503)
    await save(view, { mood: 'okay' })
    expect(await save(view, { energy: 0, mood: 'nope' } as WellnessData)).toBe(false)
    expect(view.result.current.saveError).toBe(CHECK_IN_ERRORS.empty)
    expect(view.result.current.canRetry).toBe(false)
    expect(view.react).not.toHaveBeenCalled()
    await save(view, { mood: 'okay' })
    expect(view.react).toHaveBeenCalledTimes(1)
    const [[state, opts]] = view.react.mock.calls
    expect(state).toBe('motivational')
    expect(BUNNY_LINES.motivational).toContain(opts?.line)
    expect(opts?.line).not.toContain('okay')
  })

  it('converges with a hub check-in written for the same day after the Buddy screen loaded', async () => {
    const api = fakeServer()
    const view = mount()
    await loaded(view)
    // The hub CheckInCard path (useWellnessHub.saveCheckIn) creates with the same key.
    await records.create('wellness_log', { clientId: `wellness_log-${TODAY}`, date: TODAY, data: { acne: 2, sleepHours: 7.5 } })
    expect(await save(view, { mood: 'calm', energy: 4 })).toBe(true)
    expect(api.store).toHaveLength(1)
    expect(api.store[0].data).toEqual({ mood: 'calm', energy: 4 })
    // The idempotent POST returned the hub record, so the hook updated it instead of creating another.
    expect(api.writes().map((w) => w.method)).toEqual(['POST', 'POST', 'PUT'])

    // Starting the draft from `value` keeps hub fields the Buddy screen does not show.
    api.store[0].data = { ...api.store[0].data, acne: 1 }
    await act(async () => { await view.result.current.reload() })
    expect(await save(view, { ...view.result.current.value, notes: 'ok' })).toBe(true)
    expect(api.store).toHaveLength(1)
    expect(api.store[0].data).toEqual({ mood: 'calm', energy: 4, acne: 1, notes: 'ok' })
  })
})

const DAY_MS = 86_400_000
const isoArb = fc.integer({ min: 0, max: 36_500 }).map((d) => new Date(Date.UTC(2000, 0, 1) + d * DAY_MS).toISOString().slice(0, 10))
const draftArb: fc.Arbitrary<WellnessData> = fc.record({
  energy: fc.integer({ min: -1, max: 7 }),
  sleepQuality: fc.integer({ min: 0, max: 6 }),
  sleepHours: fc.integer({ min: -2, max: 52 }).map((h) => h / 2),
  mood: fc.constantFrom(...MOODS.map((m) => m.id), 'nope', ''),
  notes: fc.string({ maxLength: 20 }),
  nutrition: fc.record({ veg: fc.integer({ min: -1, max: 25 }) }, { requiredKeys: [] }),
}, { requiredKeys: [] })

describe('Property 11', () => {
  // Feature: phase-9-assistant-planner, Property 11: The daily check-in reuses the per-day wellness key
  /** Validates: Requirements 11.3, 11.4, 18.9 */
  it('every write for a day uses wellness_log-<date> and cleanWellness, and leaves one record per day', async () => {
    await fc.assert(
      fc.asyncProperty(isoArb, fc.boolean(), fc.array(draftArb, { minLength: 1, maxLength: 3 }), async (date, hubFirst, drafts) => {
        const api = fakeServer(hubFirst ? [{ date, data: { acne: 1 } }] : [])
        const view = mount(date)
        try {
          await loaded(view)
          let last: WellnessData | null = hubFirst ? { acne: 1 } : null
          for (const draft of drafts) {
            const clean = cleanWellness(draft)
            const before = api.writes().length
            const ok = await save(view, draft)
            const empty = Object.keys(clean).length === 0
            expect(ok).toBe(!empty)
            if (empty) expect(api.writes()).toHaveLength(before)
            else last = clean
            for (const w of api.writes().slice(before)) {
              expect(w.body?.date).toBe(date)
              expect(w.body?.data).toEqual(clean)
              if (w.method === 'POST') expect(w.body?.clientId).toBe(`wellness_log-${date}`)
            }
          }
          const rows = api.store.filter((r) => r.date === date)
          expect(rows).toHaveLength(last ? 1 : 0)
          if (last) {
            expect(rows[0].clientId).toBe(`wellness_log-${date}`)
            expect(rows[0].data).toEqual(last)
          }
          expect(view.react).toHaveBeenCalledTimes(drafts.filter((d) => Object.keys(cleanWellness(d)).length > 0).length)
        } finally {
          view.unmount()
          vi.unstubAllGlobals()
        }
      }),
      { numRuns: 100 },
    )
  }, 120_000)
})
