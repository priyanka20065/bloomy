import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICINE_IMPORT_ERRORS,
  MEDICINE_LOG_ACTION_ERRORS,
  MEDICINE_LOGS_LOAD_ERROR,
  MEDICINES_LOAD_ERROR,
  useMedicines,
} from '../lib/hooks/useMedicines'
import {
  CARE_REACTION_LINES,
  scheduledClientId,
  type MedicineImportConfiguration,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

type RecordType = 'medicine' | 'medicine_log'
type StoredRow = RecordView<Record<string, unknown>>
type HookResult = { current: ReturnType<typeof useMedicines> }

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const YESTERDAY = '2026-03-11'
const TOMORROW = '2026-03-13'
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const YESTERDAY_LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
/** User-entered strings that must never reach a Bunny line. */
const PRIVATE_NAME = 'Private brand name'
const PRIVATE_NOTE = 'Private routine note'
const AS_NEEDED_SETUP: MedicineImportConfiguration = {
  kind: 'medicine',
  scheduleMode: 'as_needed',
  startDate: null,
  status: 'active',
}

/** Instants relative to the fixed clock stay valid in every host time zone. */
const minutesBeforeNow = (minutes: number): string =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString()

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const scheduledMedicine = (): StoredRow => ({
  id: MEDICINE_ID,
  type: 'medicine',
  clientId: `medicine-${MEDICINE_ID}`,
  date: null,
  data: {
    name: PRIVATE_NAME,
    kind: 'medicine',
    scheduleMode: 'scheduled',
    times: ['08:00'],
    status: 'active',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const yesterdayLog = (): StoredRow => ({
  id: YESTERDAY_LOG_ID,
  type: 'medicine_log',
  clientId: scheduledClientId(MEDICINE_ID, YESTERDAY, '08:00'),
  date: YESTERDAY,
  data: {
    medicineId: MEDICINE_ID,
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: minutesBeforeNow(1_680),
  },
  createdAt: `${YESTERDAY}T08:05:01.000Z`,
  updatedAt: `${YESTERDAY}T08:05:01.000Z`,
})

/** In-memory Record API with user-scoped clientId idempotency and a cascading medicine delete. */
function fakeServer(seed: {
  profileMedicines?: readonly string[]
  medicines?: readonly StoredRow[]
  logs?: readonly StoredRow[]
} = {}) {
  const calls: Array<{ method: string; path: string }> = []
  const stores: Record<RecordType, StoredRow[]> = {
    medicine: structuredClone([...(seed.medicines ?? [])]),
    medicine_log: structuredClone([...(seed.logs ?? [])]),
  }
  /** Upcoming failure statuses keyed by `METHOD type`; an empty queue lets the request succeed. */
  const failures = new Map<string, number[]>()
  let writes = 0

  localStorage.setItem('bloomly.token', 'medicine-feedback-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify({
    id: 'user-1',
    email: 'feedback@example.com',
    name: 'Feedback User',
    // A persisted true flag keeps every flow here free of profile writes.
    profile: {
      onboardingCompleted: true,
      structuredMedicines: true,
      medicines: seed.profileMedicines ?? [],
    },
  }))

  const fetchMock = vi.fn(async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, path: url.pathname })

    const match = /^\/api\/records\/(medicine_log|medicine)(?:\/([^/]+))?$/.exec(url.pathname)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const type = match[1] as RecordType
    const id = match[2] === undefined ? null : decodeURIComponent(match[2])

    const failure = failures.get(`${method} ${type}`)?.shift()
    if (failure !== undefined) return jsonResponse({ error: 'private server detail' }, failure)

    if (method === 'GET' && id === null) {
      const from = url.searchParams.get('from') ?? '0000-01-01'
      const to = url.searchParams.get('to') ?? '9999-12-31'
      return jsonResponse(structuredClone(stores[type].filter((row) =>
        type === 'medicine' || (row.date !== null && row.date >= from && row.date <= to))))
    }

    writes += 1
    const stamp = new Date(NOW.getTime() + writes * 1_000).toISOString()
    if (method === 'POST' && id === null && body) {
      const existing = stores[type].find((row) => row.clientId === body.clientId)
      if (existing) return jsonResponse(structuredClone(existing))
      const row: StoredRow = {
        id: `123e4567-e89b-12d3-a456-${String(426614176000 + writes)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        createdAt: stamp,
        updatedAt: stamp,
      }
      stores[type].push(row)
      return jsonResponse(structuredClone(row))
    }

    const index = stores[type].findIndex((row) => row.id === id)
    if (index < 0) return jsonResponse({ error: 'missing' }, 404)
    if (method === 'PUT' && body) {
      stores[type][index] = {
        ...stores[type][index],
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        updatedAt: stamp,
      }
      return jsonResponse(structuredClone(stores[type][index]))
    }
    if (method === 'DELETE') {
      stores[type].splice(index, 1)
      if (type === 'medicine') {
        stores.medicine_log = stores.medicine_log.filter((row) => row.data.medicineId !== id)
      }
      return new Response(null, { status: 204 })
    }
    return jsonResponse({ error: 'Unexpected method' }, 405)
  })

  vi.stubGlobal('fetch', fetchMock)
  return {
    stores,
    failNext: (key: `${'GET' | 'POST' | 'PUT' | 'DELETE'} ${RecordType}`, status = 503) => {
      failures.set(key, [...(failures.get(key) ?? []), status])
    },
    /** Every attempted write, including failed ones, in request order. */
    writes: () => calls
      .filter((call) => call.method !== 'GET')
      .map((call) => `${call.method} ${call.path}`),
  }
}

function mountHook() {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthProvider>
      <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
    </AuthProvider>
  )
  const view = renderHook(() => useMedicines(), { wrapper })
  return { ...view, react }
}

const waitUntilLoaded = (result: HookResult) =>
  waitFor(() => expect(result.current.loading).toBe(false))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useMedicines success reactions', () => {
  it('reacts Happy once per confirmed taken mark and never for failure, edit, skip, undo, or delete', async () => {
    const api = fakeServer({ medicines: [scheduledMedicine()] })
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const todayLog = () => view.result.current.today[0].log!

    expect(view.result.current.today[0]).toMatchObject({
      medicineId: MEDICINE_ID,
      date: TODAY,
      time: '08:00',
      log: null,
    })

    api.failNext('POST medicine_log')
    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'taken')).toBeNull()
    })
    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.mark)
    expect(view.result.current.retryState).toMatchObject({ action: 'mark', status: 'taken' })
    expect(view.result.current.today[0].log).toBeNull()
    expect(view.react).not.toHaveBeenCalled()

    // Only the confirmed save reacts, with the fixed identifier-free line.
    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })
    expect(todayLog().status).toBe('taken')
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()
    expect(view.react.mock.calls).toEqual([['happy', { line: CARE_REACTION_LINES.taken }]])
    const logId = todayLog().id

    await act(async () => {
      expect(await view.result.current.editLog(todayLog(), {
        status: 'skipped',
        note: PRIVATE_NOTE,
      })).not.toBeNull()
    })
    // An edit that ends in taken is still an edit, not a new taken mark.
    await act(async () => {
      expect(await view.result.current.editLog(todayLog(), { status: 'taken' })).not.toBeNull()
    })
    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'skipped'))
        .not.toBeNull()
    })
    await act(async () => {
      expect(await view.result.current.undo(todayLog())).toBe(true)
    })
    expect(view.result.current.today[0].log).toBeNull()

    api.failNext('POST medicine_log')
    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'taken')).toBeNull()
    })
    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.mark)

    // A later successful action replaces the earlier failure instead of inheriting it.
    await act(async () => {
      expect(await view.result.current.remove(view.result.current.medicines[0])).toBe(true)
    })
    expect(view.result.current.medicines).toEqual([])
    expect(view.result.current.action).toBeNull()
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()

    expect(api.writes()).toEqual([
      'POST /api/records/medicine_log',
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${logId}`,
      `PUT /api/records/medicine_log/${logId}`,
      `PUT /api/records/medicine_log/${logId}`,
      `DELETE /api/records/medicine_log/${logId}`,
      'POST /api/records/medicine_log',
      `DELETE /api/records/medicine/${MEDICINE_ID}`,
    ])
    expect(view.react).toHaveBeenCalledTimes(1)
    const emitted = JSON.stringify(view.react.mock.calls)
    expect(emitted).not.toContain(PRIVATE_NAME)
    expect(emitted).not.toContain(PRIVATE_NOTE)
  })
})

describe('useMedicines list errors and stale success', () => {
  it('keeps a failed log list error through successful log writes until the list reloads', async () => {
    const api = fakeServer({ medicines: [scheduledMedicine()], logs: [yesterdayLog()] })
    api.failNext('GET medicine_log')
    const view = mountHook()
    await waitUntilLoaded(view.result)
    expect(view.result.current.logsError).toBe(MEDICINE_LOGS_LOAD_ERROR)

    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'skipped'))
        .not.toBeNull()
    })
    const saved = view.result.current.today[0].log!
    // The saved row is shown, but it does not stand in for the unloaded history.
    expect(view.result.current.logs.map(({ id }) => id)).toEqual([saved.id])
    expect(view.result.current.logsError).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.error).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.actionError).toBeNull()

    await act(async () => {
      expect(await view.result.current.undo(saved)).toBe(true)
    })
    expect(view.result.current.logs).toEqual([])
    expect(view.result.current.logsError).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.empty).toBe(false)

    await act(async () => {
      await view.result.current.reloadLogs()
    })
    expect(view.result.current.logsError).toBeNull()
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.logs.map(({ id }) => id)).toEqual([YESTERDAY_LOG_ID])
  })

  it('keeps a failed medicine list error through successful medicine writes until the list reloads', async () => {
    const api = fakeServer({ medicines: [scheduledMedicine()] })
    api.failNext('GET medicine')
    const view = mountHook()
    await waitUntilLoaded(view.result)
    expect(view.result.current.medicinesError).toBe(MEDICINES_LOAD_ERROR)

    await act(async () => {
      expect(await view.result.current.create({
        name: 'Evening routine',
        kind: 'supplement',
        scheduleMode: 'as_needed',
        status: 'active',
        startDate: null,
      })).not.toBeNull()
    })
    const created = view.result.current.medicines[0]
    expect(view.result.current.medicines.map(({ name }) => name)).toEqual(['Evening routine'])
    expect(view.result.current.medicinesError).toBe(MEDICINES_LOAD_ERROR)
    expect(view.result.current.error).toBe(MEDICINES_LOAD_ERROR)
    expect(view.result.current.loading).toBe(false)
    expect(view.result.current.empty).toBe(false)

    await act(async () => {
      expect(await view.result.current.archive(created)).toBe(true)
    })
    expect(view.result.current.archived.map(({ id }) => id)).toEqual([created.id])
    expect(view.result.current.medicinesError).toBe(MEDICINES_LOAD_ERROR)

    await act(async () => {
      await view.result.current.reloadMedicines()
    })
    expect(view.result.current.medicinesError).toBeNull()
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.medicines.map(({ id }) => id).sort())
      .toEqual([MEDICINE_ID, created.id].sort())
    expect(api.stores.medicine).toHaveLength(2)
  })

  it('drops an earlier import report once a rejected import or a different action supersedes it', async () => {
    const api = fakeServer({ profileMedicines: ['Zinc', 'Iron', 'Magnesium'] })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const importNamed = async (name: string) => {
      const candidate = view.result.current.importPlan.candidates.find((entry) => entry.name === name)
      if (!candidate) throw new Error(`Missing import candidate ${name}`)
      await act(async () => {
        await view.result.current.importLegacy([{ candidate, draft: AS_NEEDED_SETUP }])
      })
    }

    await importNamed('Zinc')
    expect(view.result.current.importReport).toEqual({
      created: 1,
      matched: 0,
      skipped: 2,
      notImported: 0,
      convertedLogs: 0,
      incomplete: 0,
    })

    // A new import rejected before any request must not show the earlier import's counts.
    await act(async () => {
      expect(await view.result.current.importLegacy([{
        candidate: { sourceIndex: 0, name: 'Copper', normalizedName: 'copper' },
        draft: AS_NEEDED_SETUP,
      }])).toBeNull()
    })
    expect(view.result.current.actionError).toBe(MEDICINE_IMPORT_ERRORS.outdated)
    expect(view.result.current.importReport).toBeNull()

    await importNamed('Iron')
    expect(view.result.current.importReport).toEqual({
      created: 1,
      matched: 1,
      skipped: 1,
      notImported: 0,
      convertedLogs: 0,
      incomplete: 0,
    })

    // A different action's validation failure also supersedes the completed report.
    const zinc = view.result.current.medicines.find(({ name }) => name === 'Zinc')!
    await act(async () => {
      expect(await view.result.current.logAsNeeded(zinc, {
        date: TOMORROW,
        status: 'taken',
        loggedAt: NOW.toISOString(),
      })).toBeNull()
    })
    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.asNeededFuture)
    expect(view.result.current.importReport).toBeNull()

    // A partial import keeps its counts and retry only until a different action begins.
    api.failNext('POST medicine')
    await importNamed('Magnesium')
    expect(view.result.current.importReport).toEqual({
      created: 0,
      matched: 2,
      skipped: 0,
      notImported: 0,
      convertedLogs: 0,
      incomplete: 1,
    })
    expect(view.result.current.actionError).toBe(MEDICINE_IMPORT_ERRORS.failed)
    expect(view.result.current.retryState).toEqual({ action: 'import' })

    await act(async () => {
      expect(await view.result.current.logAsNeeded(zinc, {
        date: TODAY,
        status: 'taken',
        loggedAt: minutesBeforeNow(5),
      })).not.toBeNull()
    })
    expect(view.result.current.importReport).toBeNull()
    expect(view.result.current.action).toBeNull()
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()

    // The abandoned import cannot resume through a stale retry; its candidate is planned again.
    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(false)
    })
    expect(view.result.current.importPlan.candidates.map(({ name }) => name))
      .toEqual(['Magnesium'])
    expect(api.writes()).toEqual([
      'POST /api/records/medicine',
      'POST /api/records/medicine',
      'POST /api/records/medicine',
      'POST /api/records/medicine_log',
    ])
    expect(view.react).not.toHaveBeenCalled()
  })
})
