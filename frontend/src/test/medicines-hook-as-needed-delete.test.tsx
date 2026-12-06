import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICINE_ACTION_ERRORS,
  MEDICINE_LOG_ACTION_ERRORS,
  useMedicines,
} from '../lib/hooks/useMedicines'
import {
  asNeededClientId,
  scheduledClientId,
  type ISODate,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

interface ApiCall {
  method: string
  path: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const YESTERDAY = '2026-03-11'
const TOMORROW = '2026-03-13'
const OFFSET = String(-NOW.getTimezoneOffset())
const SCHEDULED_ID = '123e4567-e89b-12d3-a456-426614174001'
const AS_NEEDED_ID = '123e4567-e89b-12d3-a456-426614174002'
const ARCHIVED_AS_NEEDED_ID = '123e4567-e89b-12d3-a456-426614174003'
const SCHEDULED_LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const AS_NEEDED_LOG_ID = '123e4567-e89b-12d3-a456-426614174102'
const UNRELATED_LOG_ID = '123e4567-e89b-12d3-a456-426614174103'
const AS_NEEDED_SUFFIX = '123e4567-e89b-12d3-a456-426614174901'
const AS_NEEDED_KEY = new RegExp(
  `^medicine-log:${AS_NEEDED_ID}:as-needed:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
)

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

const medicineRow = (id: string, data: Partial<MedicineData>): RecordView<MedicineData> => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: {
    name: 'Routine item',
    kind: 'medicine',
    scheduleMode: 'scheduled',
    times: ['08:00'],
    status: 'active',
    ...data,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const scheduledLogRow = (id: string, date: ISODate): RecordView<MedicineLogData> => ({
  id,
  type: 'medicine_log',
  clientId: scheduledClientId(SCHEDULED_ID, date, '08:00'),
  date,
  data: {
    medicineId: SCHEDULED_ID,
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: minutesBeforeNow(date === TODAY ? 240 : 1_680),
  },
  createdAt: `${date}T08:05:01.000Z`,
  updatedAt: `${date}T08:05:01.000Z`,
})

function fakeApi() {
  const calls: ApiCall[] = []
  const medicines = [
    medicineRow(SCHEDULED_ID, { name: 'Scheduled item' }),
    medicineRow(AS_NEEDED_ID, {
      name: 'As needed item',
      kind: 'supplement',
      scheduleMode: 'as_needed',
      times: undefined,
    }),
    medicineRow(ARCHIVED_AS_NEEDED_ID, {
      name: 'Archived item',
      scheduleMode: 'as_needed',
      times: undefined,
      status: 'archived',
    }),
  ]
  const logs: RecordView<MedicineLogData>[] = [
    scheduledLogRow(SCHEDULED_LOG_ID, TODAY),
    {
      id: AS_NEEDED_LOG_ID,
      type: 'medicine_log',
      clientId: asNeededClientId(AS_NEEDED_ID, AS_NEEDED_SUFFIX),
      date: YESTERDAY,
      data: { medicineId: AS_NEEDED_ID, status: 'taken', loggedAt: minutesBeforeNow(1_560) },
      createdAt: `${YESTERDAY}T14:00:01.000Z`,
      updatedAt: `${YESTERDAY}T14:00:01.000Z`,
    },
  ]
  const controls = {
    /** `after-save` persists the entry and then loses the success response. */
    failNextPost: null as null | 'after-save',
    deleteStatuses: [] as number[],
    holdLists: false,
  }
  const held: Array<() => void> = []
  let createdCount = 0

  const fetchMock = vi.fn(async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({
      method,
      path: url.pathname,
      body,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    })

    if (method === 'GET') {
      let snapshot: unknown
      if (url.pathname === '/api/records/medicine') {
        snapshot = structuredClone(medicines)
      } else if (url.pathname === '/api/records/medicine_log') {
        const from = url.searchParams.get('from') ?? ''
        const to = url.searchParams.get('to') ?? '9999-12-31'
        snapshot = structuredClone(logs.filter((log) => log.date! >= from && log.date! <= to))
      } else {
        return jsonResponse({ error: 'Unexpected request' }, 404)
      }
      // A held list is read now, as the server would, and delivered only when released.
      if (!controls.holdLists) return jsonResponse(snapshot)
      return new Promise<Response>((resolve) => {
        held.push(() => resolve(jsonResponse(snapshot)))
      })
    }

    if (method === 'POST' && url.pathname === '/api/records/medicine_log') {
      const failure = controls.failNextPost
      controls.failNextPost = null
      const existing = logs.find((log) => log.clientId === body?.clientId)
      if (existing) return jsonResponse(existing)

      createdCount += 1
      const created: RecordView<MedicineLogData> = {
        id: `123e4567-e89b-12d3-a456-${String(426614174200 + createdCount)}`,
        type: 'medicine_log',
        clientId: String(body?.clientId),
        date: String(body?.date),
        data: structuredClone(body?.data) as unknown as MedicineLogData,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }
      logs.push(created)
      if (failure === 'after-save') return jsonResponse({ error: 'private server detail' }, 503)
      return jsonResponse(created)
    }

    const medicineMatch = /^\/api\/records\/medicine\/([^/]+)$/.exec(url.pathname)
    if (method === 'DELETE' && medicineMatch) {
      const id = decodeURIComponent(medicineMatch[1])
      const status = controls.deleteStatuses.shift() ?? 204
      if (status === 200) return jsonResponse({ id })
      if (status !== 204) return jsonResponse({ error: 'private server detail' }, status)

      // Transactional cascade, as the backend's owned-record delete performs it.
      const medicineIndex = medicines.findIndex((medicine) => medicine.id === id)
      if (medicineIndex < 0) return jsonResponse({ error: 'missing' }, 404)
      medicines.splice(medicineIndex, 1)
      for (let index = logs.length - 1; index >= 0; index -= 1) {
        if (logs[index].data.medicineId === id) logs.splice(index, 1)
      }
      return new Response(null, { status: 204 })
    }

    return jsonResponse({ error: 'Unexpected request' }, 405)
  })

  vi.stubGlobal('fetch', fetchMock)
  return {
    calls,
    controls,
    logs,
    heldCount: () => held.length,
    releaseLists: () => {
      controls.holdLists = false
      for (const release of held.splice(0)) release()
    },
  }
}

const writeCalls = (calls: readonly ApiCall[]): ApiCall[] =>
  calls.filter((call) => call.method !== 'GET')

function mountHook() {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
  )
  const view = renderHook(() => useMedicines(), { wrapper })
  return { ...view, react }
}

type HookResult = { current: ReturnType<typeof useMedicines> }

const waitUntilLoaded = (result: HookResult) =>
  waitFor(() => expect(result.current.loading).toBe(false))

const medicineById = (result: HookResult, id: string) =>
  result.current.medicines.find((medicine) => medicine.id === id)!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  localStorage.setItem('bloomly.token', 'as-needed-delete-test-token')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useMedicines as-needed entries', () => {
  it('keeps repeated same-day entries distinct with fresh keys and an optional time', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const medicine = medicineById(view.result, AS_NEEDED_ID)
    const scheduledToday = view.result.current.today

    await act(async () => {
      expect(await view.result.current.logAsNeeded(medicine, {
        date: TODAY,
        scheduledTime: '10:15',
        status: 'taken',
        loggedAt: minutesBeforeNow(105),
        note: 'After lunch',
      })).toMatchObject({ medicineId: AS_NEEDED_ID, scheduledTime: '10:15', note: 'After lunch' })
    })
    await act(async () => {
      expect(await view.result.current.logAsNeeded(medicine, {
        date: TODAY,
        status: 'taken',
        loggedAt: minutesBeforeNow(10),
      })).toMatchObject({ medicineId: AS_NEEDED_ID, status: 'taken' })
    })

    const [first, second] = writeCalls(api.calls)
    expect([first, second].map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/records/medicine_log',
      'POST /api/records/medicine_log',
    ])
    expect(first.body).toMatchObject({
      date: TODAY,
      data: { medicineId: AS_NEEDED_ID, scheduledTime: '10:15', status: 'taken' },
    })
    expect(second.body?.data).not.toHaveProperty('scheduledTime')
    expect([first, second].every((call) => call.headers['x-bloomly-utc-offset-minutes'] === OFFSET))
      .toBe(true)

    const keys = [first.body?.clientId, second.body?.clientId] as string[]
    expect(keys.every((key) => AS_NEEDED_KEY.test(key))).toBe(true)
    expect(new Set(keys).size).toBe(2)

    const todayEntries = view.result.current.logs.filter((log) =>
      log.medicineId === AS_NEEDED_ID && log.date === TODAY)
    expect(new Set(todayEntries.map(({ clientId }) => clientId))).toEqual(new Set(keys))
    expect(todayEntries.find(({ clientId }) => clientId === keys[1])?.scheduledTime).toBeUndefined()
    expect(view.result.current.history.get(TODAY)?.filter((log) => log.medicineId === AS_NEEDED_ID))
      .toHaveLength(2)
    expect(view.result.current.today).toEqual(scheduledToday)
    expect(view.react).not.toHaveBeenCalled()
  })

  it('rejects future dates and medicines without an active as-needed routine before any request', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const draft = { date: TODAY, status: 'taken' as const, loggedAt: minutesBeforeNow(5) }

    await act(async () => {
      expect(await view.result.current.logAsNeeded(
        medicineById(view.result, AS_NEEDED_ID),
        { ...draft, date: TOMORROW },
      )).toBeNull()
    })
    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.asNeededFuture)

    for (const id of [SCHEDULED_ID, ARCHIVED_AS_NEEDED_ID]) {
      await act(async () => {
        expect(await view.result.current.logAsNeeded(medicineById(view.result, id), draft))
          .toBeNull()
      })
      expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.asNeededUnavailable)
    }

    expect(view.result.current.retryState).toBeNull()
    expect(writeCalls(api.calls)).toEqual([])
  })

  it('retries a failed entry with the same key and reconciles the existing server record', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const confirmedLogs = view.result.current.logs

    api.controls.failNextPost = 'after-save'
    await act(async () => {
      expect(await view.result.current.logAsNeeded(medicineById(view.result, AS_NEEDED_ID), {
        date: TODAY,
        status: 'skipped',
        loggedAt: minutesBeforeNow(3),
      })).toBeNull()
    })

    const key = writeCalls(api.calls)[0].body?.clientId as string
    expect(key).toMatch(AS_NEEDED_KEY)
    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.logAsNeeded)
    expect(view.result.current.actionError).not.toContain('private')
    expect(view.result.current.logs).toEqual(confirmedLogs)
    expect(view.result.current.retryState).toMatchObject({
      action: 'logAsNeeded',
      clientId: key,
      draft: { date: TODAY, status: 'skipped' },
    })

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })

    const posts = writeCalls(api.calls)
    expect(posts).toHaveLength(2)
    expect(posts[1].body?.clientId).toBe(key)
    const stored = api.logs.filter((log) => log.clientId === key)
    expect(stored).toHaveLength(1)
    expect(view.result.current.logs.filter((log) => log.clientId === key)).toEqual([
      expect.objectContaining({ id: stored[0].id, status: 'skipped', date: TODAY }),
    ])
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()
    expect(view.react).not.toHaveBeenCalled()
  })
})

describe('useMedicines confirmed medicine deletion', () => {
  it('keeps the medicine and its logs until an exact 204, then removes every referencing log', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const medicine = medicineById(view.result, AS_NEEDED_ID)

    await act(async () => {
      expect(await view.result.current.logAsNeeded(medicine, {
        date: TODAY,
        status: 'taken',
        loggedAt: minutesBeforeNow(20),
      })).not.toBeNull()
    })
    expect(view.result.current.logs.filter((log) => log.medicineId === AS_NEEDED_ID))
      .toHaveLength(2)
    const confirmed = {
      medicines: view.result.current.medicines,
      logs: view.result.current.logs,
    }

    // A 200 is not the transactional delete acknowledgement, so nothing local changes.
    api.controls.deleteStatuses.push(200)
    await act(async () => {
      expect(await view.result.current.remove(medicine)).toBe(false)
    })

    expect(view.result.current.medicines).toEqual(confirmed.medicines)
    expect(view.result.current.logs).toEqual(confirmed.logs)
    expect(view.result.current.actionError).toBe(MEDICINE_ACTION_ERRORS.remove)
    expect(view.result.current.retryState).toMatchObject({
      action: 'remove',
      medicine: { id: AS_NEEDED_ID },
    })

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })

    expect(view.result.current.medicines.map(({ id }) => id))
      .toEqual([SCHEDULED_ID, ARCHIVED_AS_NEEDED_ID])
    expect(view.result.current.logs.map(({ id }) => id)).toEqual([SCHEDULED_LOG_ID])
    expect(view.result.current.history.get(YESTERDAY)).toBeUndefined()
    expect(view.result.current.today[0].log?.id).toBe(SCHEDULED_LOG_ID)
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()
    expect(writeCalls(api.calls).slice(1).map((call) => `${call.method} ${call.path}`)).toEqual([
      `DELETE /api/records/medicine/${AS_NEEDED_ID}`,
      `DELETE /api/records/medicine/${AS_NEEDED_ID}`,
    ])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('never lets a list response that started before the 204 restore deleted rows', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const medicine = medicineById(view.result, AS_NEEDED_ID)

    // Another device saved an unrelated log. The slow refresh below must still merge it.
    api.logs.push(scheduledLogRow(UNRELATED_LOG_ID, YESTERDAY))
    api.controls.holdLists = true
    let pendingReload!: Promise<void>
    act(() => {
      pendingReload = view.result.current.reload()
    })
    await waitFor(() => expect(api.heldCount()).toBe(2))

    await act(async () => {
      expect(await view.result.current.remove(medicine)).toBe(true)
    })
    expect(view.result.current.medicines.some(({ id }) => id === AS_NEEDED_ID)).toBe(false)

    await act(async () => {
      api.releaseLists()
      await pendingReload
    })

    expect(view.result.current.loading).toBe(false)
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.medicines.map(({ id }) => id))
      .toEqual([SCHEDULED_ID, ARCHIVED_AS_NEEDED_ID])
    expect(view.result.current.logs.some((log) => log.medicineId === AS_NEEDED_ID)).toBe(false)
    expect(view.result.current.logs.map(({ id }) => id).sort())
      .toEqual([SCHEDULED_LOG_ID, UNRELATED_LOG_ID].sort())
  })
})
