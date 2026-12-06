import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { MEDICINE_ACTION_ERRORS, MEDICINE_LOG_ACTION_ERRORS, useMedicines } from '../lib/hooks/useMedicines'
import { CARE_REACTION_LINES, expandSchedule } from '../lib/medicines'
import type { HHMM, ISODate, MedicineLog, MedicineLogStatus } from '../lib/medicines'
import type { RecordView } from '../lib/records'

// Covers what the scheduled-logs, as-needed-delete, and reactions-errors suites leave out: same-day
// keys, past creation, in-flight state, failed edit/undo retries, and a scheduled medicine cascade.

type RecordType = 'medicine' | 'medicine_log'
type StoredRow = RecordView<Record<string, unknown>>
type WriteKey = `${'POST' | 'PUT' | 'DELETE'} ${RecordType}`

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY: ISODate = '2026-03-12'
const YESTERDAY: ISODate = '2026-03-11'
const ALPHA_ID = '123e4567-e89b-12d3-a456-426614174001'
const BETA_ID = '123e4567-e89b-12d3-a456-426614174002'
const ALPHA_TODAY_LOG = '123e4567-e89b-12d3-a456-426614174101'
const ALPHA_YESTERDAY_LOG = '123e4567-e89b-12d3-a456-426614174102'
const BETA_TODAY_LOG = '123e4567-e89b-12d3-a456-426614174103'
const HAPPY = ['happy', { line: CARE_REACTION_LINES.taken }]

/** The Scheduled_Client_Id spelled out, so these checks do not trust the production helper. */
const exactKey = (medicineId: string, date: ISODate, time: HHMM): string =>
  `medicine-log:${medicineId}:${date}:${time}`

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const medicineRow = (id: string, times: HHMM[], date: ISODate | null = null): StoredRow => ({
  id, type: 'medicine', clientId: `medicine-${id}`, date,
  data: { name: 'Routine item', kind: 'medicine', scheduleMode: 'scheduled', times, status: 'active' },
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

const logRow = (
  id: string, medicineId: string, date: ISODate, time: HHMM, status: MedicineLogStatus, note?: string,
): StoredRow => {
  // An instant relative to the fixed clock stays in the past in every host time zone.
  const stamp = new Date(NOW.getTime() - (date === TODAY ? 200 : 1_600) * 60_000).toISOString()
  return {
    id, type: 'medicine_log', clientId: exactKey(medicineId, date, time), date,
    data: { medicineId, scheduledTime: time, status, loggedAt: stamp, ...(note ? { note } : {}) },
    createdAt: stamp, updatedAt: stamp,
  }
}

/** In-memory Record API with clientId idempotency, a cascading medicine delete, and gated writes. */
function fakeServer(seed: { medicines: StoredRow[]; logs?: StoredRow[] }) {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = []
  const stores: Record<RecordType, StoredRow[]> = {
    medicine: structuredClone(seed.medicines),
    medicine_log: structuredClone(seed.logs ?? []),
  }
  /** Each gate settles to a failure status, or to null to let that write proceed. */
  const gates = new Map<string, Array<Promise<number | null>>>()
  const queueGate = (key: WriteKey, gate: Promise<number | null>) =>
    gates.set(key, [...(gates.get(key) ?? []), gate])
  let writes = 0

  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? null : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, path: pathname, body })

    const match = /^\/api\/records\/(medicine_log|medicine)(?:\/([^/]+))?$/.exec(pathname)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const type = match[1] as RecordType
    const id = match[2] ?? null
    // The hook drops rows outside its requested range, so a list returns every stored row.
    if (method === 'GET') return jsonResponse(structuredClone(stores[type]))

    const gate = gates.get(`${method} ${type}`)?.shift()
    const failure = gate === undefined ? null : await gate
    if (failure !== null) return jsonResponse({ error: 'private server detail' }, failure)

    writes += 1
    const stamp = new Date(NOW.getTime() + writes * 1_000).toISOString()
    const date = typeof body?.date === 'string' ? body.date : null
    const data = structuredClone(body?.data ?? {}) as Record<string, unknown>
    if (method === 'POST' && body) {
      const existing = stores[type].find((row) => row.clientId === body.clientId)
      if (existing) return jsonResponse(structuredClone(existing))
      const row: StoredRow = {
        id: `123e4567-e89b-12d3-a456-${426614176000 + writes}`,
        type, clientId: String(body.clientId), date, data, createdAt: stamp, updatedAt: stamp,
      }
      stores[type].push(row)
      return jsonResponse(structuredClone(row))
    }

    const index = stores[type].findIndex((row) => row.id === id)
    if (index < 0) return jsonResponse({ error: 'missing' }, 404)
    if (method === 'PUT') {
      stores[type][index] = { ...stores[type][index], date, data, updatedAt: stamp }
      return jsonResponse(structuredClone(stores[type][index]))
    }
    if (method !== 'DELETE') return jsonResponse({ error: 'Unexpected method' }, 405)
    stores[type].splice(index, 1)
    if (type === 'medicine') {
      stores.medicine_log = stores.medicine_log.filter((row) => row.data.medicineId !== id)
    }
    return new Response(null, { status: 204 })
  }))

  return {
    failNext: (key: WriteKey, status = 503) => queueGate(key, Promise.resolve(status)),
    /** Holds the next matching write until the returned function settles it. */
    holdNext: (key: WriteKey) => {
      let release!: (failure: number | null) => void
      queueGate(key, new Promise<number | null>((resolve) => { release = resolve }))
      return release
    },
    posts: () => calls.filter((call) => call.method === 'POST').map((call) => call.body),
    /** Every attempted write, including failed ones, in request order. */
    writes: () => calls.filter((call) => call.method !== 'GET').map((call) => `${call.method} ${call.path}`),
  }
}

/** Mounts the hook outside AuthProvider, so no profile write can occur, and waits for both lists. */
async function mountLoaded() {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
  )
  const { result } = renderHook(() => useMedicines(), { wrapper })
  await waitFor(() => expect(result.current.loading).toBe(false))
  return { result, react }
}

/** Runs one hook action inside act and returns what it resolved to. */
async function run<T>(action: () => Promise<T>): Promise<T> {
  let value!: T
  await act(async () => { value = await action() })
  return value
}

/** The projections that a failed medicine delete must leave exactly as confirmed. */
const derivedViews = (
  { current: { medicines, logs, today, upcoming, history, summaries } }:
    { current: ReturnType<typeof useMedicines> },
) => ({ medicines, logs, today, upcoming, history, summaries })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  localStorage.setItem('bloomly.token', 'medicine-logs-test-token')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useMedicines scheduled marks', () => {
  it('POSTs same-day and past occurrences under exact keys and PUTs only the matching log', async () => {
    const api = fakeServer({ medicines: [medicineRow(ALPHA_ID, ['08:00', '20:00'])] })
    const { result, react } = await mountLoaded()
    const today = () => result.current.today

    expect(today().map(({ key, elapsed }) => [key, elapsed])).toEqual([
      [exactKey(ALPHA_ID, TODAY, '08:00'), true],
      [exactKey(ALPHA_ID, TODAY, '20:00'), false],
    ])

    // Only future Record_Dates are disabled, so a later routine time today can still be logged.
    const evening = await run(() => result.current.mark(today()[1], 'taken'))
    expect(evening).toMatchObject({ clientId: exactKey(ALPHA_ID, TODAY, '20:00'), status: 'taken' })
    const morning = await run(() => result.current.mark(today()[0], 'taken'))
    expect(morning).toMatchObject({ clientId: exactKey(ALPHA_ID, TODAY, '08:00'), status: 'taken' })
    expect(morning?.id).not.toBe(evening?.id)

    expect(await run(() => result.current.mark(today()[0], 'skipped')))
      .toMatchObject({ id: morning?.id, status: 'skipped' })
    expect(today().map(({ time, log }) => [time, log?.id, log?.status])).toEqual([
      ['08:00', morning?.id, 'skipped'],
      ['20:00', evening?.id, 'taken'],
    ])

    const [pastMorning] = expandSchedule(result.current.medicines, YESTERDAY, YESTERDAY)
    expect(await run(() => result.current.mark(pastMorning, 'skipped')))
      .toMatchObject({ date: YESTERDAY, clientId: exactKey(ALPHA_ID, YESTERDAY, '08:00') })
    expect(result.current.history.get(YESTERDAY)?.map(({ status }) => status)).toEqual(['skipped'])

    expect(api.writes()).toEqual([
      'POST /api/records/medicine_log',
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${morning?.id}`,
      'POST /api/records/medicine_log',
    ])
    expect(api.posts().map((body) => [body?.clientId, body?.date])).toEqual([
      [exactKey(ALPHA_ID, TODAY, '20:00'), TODAY],
      [exactKey(ALPHA_ID, TODAY, '08:00'), TODAY],
      [exactKey(ALPHA_ID, YESTERDAY, '08:00'), YESTERDAY],
    ])
    // Each confirmed taken mark reacts once; both skipped saves stay silent.
    expect(react.mock.calls).toEqual([HAPPY, HAPPY])
  })

  it('keeps the confirmed log during an in-flight mark and after its failure, ignoring overlapping actions', async () => {
    const api = fakeServer({
      medicines: [medicineRow(ALPHA_ID, ['08:00'])],
      logs: [logRow(ALPHA_TODAY_LOG, ALPHA_ID, TODAY, '08:00', 'skipped')],
    })
    const { result, react } = await mountLoaded()
    const confirmed = result.current.today[0]
    expect(confirmed.log).toMatchObject({ id: ALPHA_TODAY_LOG, status: 'skipped' })
    const put = `PUT /api/records/medicine_log/${ALPHA_TODAY_LOG}`

    const release = api.holdNext('PUT medicine_log')
    let pending!: Promise<MedicineLog | null>
    act(() => {
      pending = result.current.mark(confirmed, 'taken')
    })
    await waitFor(() => expect(api.writes()).toEqual([put]))

    // A repeated tap or a conflicting undo is ignored while the first save is unresolved.
    expect(await run(() => result.current.mark(confirmed, 'taken'))).toBeNull()
    expect(await run(() => result.current.undo(confirmed.log!))).toBe(false)
    expect(api.writes()).toEqual([put])
    // Saves are not optimistic: the occurrence keeps the confirmed log until the server answers.
    expect(result.current).toMatchObject({ action: 'mark', actionLoading: true, actionError: null })
    expect(result.current.today).toEqual([confirmed])

    await act(async () => {
      release(503)
      expect(await pending).toBeNull()
    })
    expect(result.current.today).toEqual([confirmed])
    expect(result.current).toMatchObject({
      actionLoading: false,
      actionError: MEDICINE_LOG_ACTION_ERRORS.mark,
      retryState: { action: 'mark', status: 'taken' },
    })
    expect(react).not.toHaveBeenCalled()

    expect(await run(() => result.current.retryAction())).toBe(true)
    expect(result.current.today[0].log).toMatchObject({ id: ALPHA_TODAY_LOG, status: 'taken' })
    expect(api.writes()).toEqual([put, put])
    expect(react.mock.calls).toEqual([HAPPY])
  })
})

describe('useMedicines failed log corrections', () => {
  it('keeps the confirmed log after a failed edit or undo and retries each by the same record id', async () => {
    const api = fakeServer({
      medicines: [medicineRow(ALPHA_ID, ['08:00'])],
      logs: [logRow(ALPHA_TODAY_LOG, ALPHA_ID, TODAY, '08:00', 'taken', 'Original note')],
    })
    const { result, react } = await mountLoaded()
    const confirmed = result.current.today[0].log!
    const path = `/api/records/medicine_log/${ALPHA_TODAY_LOG}`
    const patch = { status: 'skipped', note: 'Corrected note' } as const

    api.failNext('PUT medicine_log')
    expect(await run(() => result.current.editLog(confirmed, patch))).toBeNull()
    expect(result.current.today[0].log).toEqual(confirmed)
    expect(result.current).toMatchObject({
      actionError: MEDICINE_LOG_ACTION_ERRORS.editLog,
      retryState: { action: 'editLog', log: { id: ALPHA_TODAY_LOG }, patch },
    })

    expect(await run(() => result.current.retryAction())).toBe(true)
    const edited = result.current.today[0].log!
    expect(edited).toMatchObject({ id: ALPHA_TODAY_LOG, clientId: confirmed.clientId, ...patch })

    // A new time would detach the log from its occurrence, so the edit is refused locally.
    expect(await run(() => result.current.editLog(edited, { scheduledTime: '09:00' }))).toBeNull()
    expect(result.current).toMatchObject({
      actionError: MEDICINE_LOG_ACTION_ERRORS.editLog,
      retryState: null,
    })
    expect(result.current.today[0].log).toEqual(edited)

    api.failNext('DELETE medicine_log')
    expect(await run(() => result.current.undo(edited))).toBe(false)
    expect(result.current.today[0].log).toEqual(edited)
    expect(result.current).toMatchObject({
      actionError: MEDICINE_LOG_ACTION_ERRORS.undo,
      retryState: { action: 'undo', log: { id: ALPHA_TODAY_LOG } },
    })

    expect(await run(() => result.current.retryAction())).toBe(true)
    expect(result.current.today[0].log).toBeNull()
    expect(result.current.logs).toEqual([])
    expect(api.writes()).toEqual([`PUT ${path}`, `PUT ${path}`, `DELETE ${path}`, `DELETE ${path}`])
    expect(react).not.toHaveBeenCalled()
  })
})

describe('useMedicines scheduled medicine deletion', () => {
  it('keeps every derived view after a failed delete and drops only that medicine after a 204', async () => {
    const api = fakeServer({
      medicines: [medicineRow(ALPHA_ID, ['08:00'], YESTERDAY), medicineRow(BETA_ID, ['09:00'], YESTERDAY)],
      logs: [
        logRow(ALPHA_TODAY_LOG, ALPHA_ID, TODAY, '08:00', 'taken'),
        logRow(ALPHA_YESTERDAY_LOG, ALPHA_ID, YESTERDAY, '08:00', 'skipped'),
        logRow(BETA_TODAY_LOG, BETA_ID, TODAY, '09:00', 'taken'),
      ],
    })
    const { result, react } = await mountLoaded()
    const alpha = result.current.medicines.find(({ id }) => id === ALPHA_ID)!
    const confirmed = derivedViews(result)
    expect(confirmed.today.map(({ medicineId, log }) => [medicineId, log?.id])).toEqual([
      [ALPHA_ID, ALPHA_TODAY_LOG],
      [BETA_ID, BETA_TODAY_LOG],
    ])
    expect(confirmed.upcoming).toHaveLength(14)
    // Both schedules start yesterday, so each has two elapsed occurrences.
    expect(confirmed.summaries.seven)
      .toMatchObject({ elapsed: 4, taken: 2, skipped: 1, unlogged: 1, percentage: 50 })

    api.failNext('DELETE medicine')
    expect(await run(() => result.current.remove(alpha))).toBe(false)
    expect(derivedViews(result)).toEqual(confirmed)
    expect(result.current).toMatchObject({
      actionError: MEDICINE_ACTION_ERRORS.remove,
      retryState: { action: 'remove', medicine: { id: ALPHA_ID } },
    })

    expect(await run(() => result.current.retryAction())).toBe(true)
    const after = derivedViews(result)
    expect(after.medicines.map(({ id }) => id)).toEqual([BETA_ID])
    expect(after.logs.map(({ id }) => id)).toEqual([BETA_TODAY_LOG])
    expect(after.today.map(({ medicineId, log }) => [medicineId, log?.id]))
      .toEqual([[BETA_ID, BETA_TODAY_LOG]])
    expect(after.upcoming).toHaveLength(7)
    expect(after.upcoming.every(({ medicineId }) => medicineId === BETA_ID)).toBe(true)
    expect(after.history.get(YESTERDAY)).toBeUndefined()
    expect(after.summaries.seven)
      .toMatchObject({ elapsed: 2, taken: 1, skipped: 0, unlogged: 1, percentage: null })
    expect(result.current.actionError).toBeNull()
    const remove = `DELETE /api/records/medicine/${ALPHA_ID}`
    expect(api.writes()).toEqual([remove, remove])
    expect(react).not.toHaveBeenCalled()
  })
})
