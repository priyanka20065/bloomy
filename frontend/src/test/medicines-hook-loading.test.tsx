import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import {
  MEDICINE_LOGS_LOAD_ERROR,
  MEDICINE_ROLLOVER_GUARD_MS,
  useMedicines,
} from '../lib/hooks/useMedicines'
import {
  asNeededClientId,
  scheduledClientId,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'
import { setVisibility } from './media'

const fetchMock = vi.fn()
const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const AS_NEEDED_ID = '123e4567-e89b-12d3-a456-426614174002'
const ARCHIVED_ID = '123e4567-e89b-12d3-a456-426614174003'
const LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const AS_NEEDED_LOG_ID = '123e4567-e89b-12d3-a456-426614174102'
const LOG_SUFFIX = '123e4567-e89b-12d3-a456-426614174901'

type RecordType = 'medicine' | 'medicine_log'

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const requestType = (input: RequestInfo | URL): RecordType => {
  const match = /\/api\/records\/(medicine_log|medicine)(?:\?|$)/.exec(requestUrl(input))
  if (!match) throw new Error(`Unexpected request: ${requestUrl(input)}`)
  return match[1] as RecordType
}

const methodOf = (init: unknown): string =>
  ((init as RequestInit | undefined)?.method ?? 'GET').toUpperCase()

/** Method, path, and query of every request so far, in issue order. */
const requestLines = (): string[] => fetchMock.mock.calls.map(([input, init]) => {
  const url = new URL(requestUrl(input), 'https://bloomly.test')
  return `${methodOf(init)} ${url.pathname}${url.search}`
})

type ListenerSpy = { mock: { calls: readonly (readonly unknown[])[] } }

const visibilityListeners = (spy: ListenerSpy): unknown[] => spy.mock.calls
  .filter(([type]) => type === 'visibilitychange')
  .map(([, listener]) => listener)

const medicineRow = (
  id: string,
  data: Partial<MedicineData> = {},
  envelope: Partial<RecordView<MedicineData>> = {},
): RecordView<MedicineData> => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: {
    name: 'Daily routine',
    kind: 'medicine',
    scheduleMode: 'scheduled',
    times: ['08:00'],
    status: 'active',
    ...data,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...envelope,
})

const logRow = (
  id: string,
  data: Partial<MedicineLogData> = {},
  envelope: Partial<RecordView<MedicineLogData>> = {},
): RecordView<MedicineLogData> => ({
  id,
  type: 'medicine_log',
  clientId: scheduledClientId(MEDICINE_ID, '2026-03-12', '08:00'),
  date: '2026-03-12',
  data: {
    medicineId: MEDICINE_ID,
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: '2026-03-10T08:05:00.000Z',
    ...data,
  },
  createdAt: '2026-03-12T08:05:01.000Z',
  updatedAt: '2026-03-12T08:05:01.000Z',
  ...envelope,
})

function deferredResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const waitUntilSettled = (result: { current: ReturnType<typeof useMedicines> }) =>
  waitFor(() => expect(result.current.loading).toBe(false))

const settleFakeTimers = async (milliseconds = 0): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  localStorage.setItem('bloomly.token', 'medicine-hook-test-token')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useMedicines loading and authoritative state', () => {
  it('starts both GETs in parallel, queries exactly 30 Local_Days through today, and writes nothing on mount', async () => {
    const pending = {
      medicine: deferredResponse(),
      medicine_log: deferredResponse(),
    }
    fetchMock.mockImplementation((input: RequestInfo | URL) => pending[requestType(input)].promise)

    const view = renderHook(() => useMedicines())

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(new Set(fetchMock.mock.calls.map(([input]) => requestType(input)))).toEqual(
      new Set<RecordType>(['medicine', 'medicine_log']),
    )
    expect(view.result.current.loading).toBe(true)
    expect(view.result.current.medicinesLoading).toBe(true)
    expect(view.result.current.logsLoading).toBe(true)
    expect(view.result.current.empty).toBe(false)

    const medicineCall = fetchMock.mock.calls.find(([input]) => requestType(input) === 'medicine')
    const logCall = fetchMock.mock.calls.find(([input]) => requestType(input) === 'medicine_log')
    expect(requestUrl(medicineCall![0])).toBe('/api/records/medicine')

    const logUrl = new URL(requestUrl(logCall![0]), 'https://bloomly.test')
    expect(logUrl.searchParams.get('from')).toBe('2026-02-11')
    expect(logUrl.searchParams.get('to')).toBe('2026-03-12')
    expect(logUrl.searchParams.get('to')).not.toBe('2026-03-13')

    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', body: undefined })
      const headers = (init as RequestInit).headers as Record<string, string>
      expect(Object.keys(headers).map((name) => name.toLowerCase()))
        .not.toContain('x-bloomly-utc-offset-minutes')
    }

    pending.medicine.resolve(jsonResponse([]))
    await waitFor(() => expect(view.result.current.medicinesLoading).toBe(false))
    expect(view.result.current.loading).toBe(true)
    expect(view.result.current.logsLoading).toBe(true)

    pending.medicine_log.resolve(jsonResponse([]))
    await waitUntilSettled(view.result)
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.empty).toBe(true)
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).method === 'GET')).toBe(true)
  })

  it('retains each last confirmed slice on partial retry failure and retries only the failed list', async () => {
    const initialMedicine = medicineRow(MEDICINE_ID, { name: 'Confirmed medicine' })
    const refreshedMedicine = medicineRow(
      MEDICINE_ID,
      { name: 'Server-refreshed medicine' },
      { updatedAt: '2026-03-12T10:00:00.000Z' },
    )
    const initialLog = logRow(LOG_ID)
    const refreshedLog = logRow(
      LOG_ID,
      { status: 'skipped' },
      { updatedAt: '2026-03-12T11:00:00.000Z' },
    )
    const queued: Record<RecordType, Response[]> = {
      medicine: [jsonResponse([initialMedicine]), jsonResponse([refreshedMedicine])],
      medicine_log: [
        jsonResponse([initialLog]),
        jsonResponse({ error: 'database details must not escape' }, 503),
        jsonResponse([refreshedLog]),
      ],
    }
    const calls: RecordType[] = []
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const type = requestType(input)
      calls.push(type)
      const response = queued[type].shift()
      if (!response) throw new Error(`No queued ${type} response`)
      return Promise.resolve(response)
    })

    const view = renderHook(() => useMedicines())
    await waitUntilSettled(view.result)
    expect(view.result.current.medicines[0].name).toBe('Confirmed medicine')
    expect(view.result.current.logs[0].status).toBe('taken')

    await act(async () => {
      await view.result.current.reload()
    })

    expect(view.result.current.medicines[0].name).toBe('Server-refreshed medicine')
    expect(view.result.current.medicinesError).toBeNull()
    expect(view.result.current.logs[0].status).toBe('taken')
    expect(view.result.current.logsError).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.error).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.error).not.toContain('database')
    expect(view.result.current.empty).toBe(false)

    await act(async () => {
      await view.result.current.reloadLogs()
    })

    expect(view.result.current.logsError).toBeNull()
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.logs).toHaveLength(1)
    expect(view.result.current.logs[0].status).toBe('skipped')
    expect(calls.filter((type) => type === 'medicine')).toHaveLength(2)
    expect(calls.filter((type) => type === 'medicine_log')).toHaveLength(3)
  })

  it('drops malformed and out-of-range rows, keeps the newest duplicate, and derives every projection from confirmed state', async () => {
    const olderMedicine = medicineRow(
      MEDICINE_ID,
      { name: 'Older routine' },
      { updatedAt: '2026-03-10T00:00:00.000Z' },
    )
    const newerMedicine = medicineRow(
      MEDICINE_ID,
      { name: 'Current routine' },
      { updatedAt: '2026-03-11T00:00:00.000Z' },
    )
    const asNeededMedicine = medicineRow(AS_NEEDED_ID, {
      name: 'As needed item',
      kind: 'supplement',
      scheduleMode: 'as_needed',
      times: undefined,
    })
    const archivedMedicine = medicineRow(ARCHIVED_ID, {
      name: 'Archived item',
      status: 'archived',
    })

    const olderTodayLog = logRow(
      LOG_ID,
      { status: 'skipped' },
      { updatedAt: '2026-03-12T08:06:00.000Z' },
    )
    const newestTodayLog = logRow(
      LOG_ID,
      { status: 'taken' },
      { updatedAt: '2026-03-12T09:00:00.000Z' },
    )
    const yesterdayLog = logRow(
      '123e4567-e89b-12d3-a456-426614174103',
      { status: 'skipped', loggedAt: '2026-03-11T08:05:00.000Z' },
      {
        date: '2026-03-11',
        clientId: scheduledClientId(MEDICINE_ID, '2026-03-11', '08:00'),
        createdAt: '2026-03-11T08:05:01.000Z',
        updatedAt: '2026-03-11T08:05:01.000Z',
      },
    )
    const asNeededLog = logRow(
      AS_NEEDED_LOG_ID,
      {
        medicineId: AS_NEEDED_ID,
        scheduledTime: undefined,
        status: 'taken',
        loggedAt: '2026-03-11T10:00:00.000Z',
      },
      { clientId: asNeededClientId(AS_NEEDED_ID, LOG_SUFFIX) },
    )
    const outOfRangeLog = logRow(
      '123e4567-e89b-12d3-a456-426614174104',
      { loggedAt: '2026-02-10T08:00:00.000Z' },
      {
        date: '2026-02-10',
        clientId: scheduledClientId(MEDICINE_ID, '2026-02-10', '08:00'),
      },
    )

    fetchMock.mockImplementation((input: RequestInfo | URL) => Promise.resolve(jsonResponse(
      requestType(input) === 'medicine'
        ? [
            null,
            olderMedicine,
            { ...medicineRow('not-a-uuid'), id: 'not-a-uuid' },
            { ...medicineRow(MEDICINE_ID), type: 'appointment' },
            { ...medicineRow('123e4567-e89b-12d3-a456-426614174009'), data: { name: 'Broken' } },
            newerMedicine,
            asNeededMedicine,
            archivedMedicine,
          ]
        : [
            null,
            olderTodayLog,
            { ...logRow('123e4567-e89b-12d3-a456-426614174109'), data: { status: 'unknown' } },
            outOfRangeLog,
            newestTodayLog,
            yesterdayLog,
            asNeededLog,
          ],
    )))

    const view = renderHook(() => useMedicines())
    await waitUntilSettled(view.result)

    expect(view.result.current.medicines.map(({ id, name }) => [id, name])).toEqual([
      [MEDICINE_ID, 'Current routine'],
      [AS_NEEDED_ID, 'As needed item'],
      [ARCHIVED_ID, 'Archived item'],
    ])
    expect(view.result.current.allMedicines).toBe(view.result.current.medicines)
    expect(view.result.current.active.map(({ id }) => id)).toEqual([MEDICINE_ID, AS_NEEDED_ID])
    expect(view.result.current.archived.map(({ id }) => id)).toEqual([ARCHIVED_ID])

    expect(view.result.current.logs).toHaveLength(3)
    expect(view.result.current.logs.find(({ id }) => id === LOG_ID)?.status).toBe('taken')
    expect(view.result.current.logs.some(({ date }) => date === '2026-02-10')).toBe(false)
    expect([...view.result.current.history.keys()]).toEqual(['2026-03-12', '2026-03-11'])

    expect(view.result.current.today).toHaveLength(1)
    expect(view.result.current.today[0]).toMatchObject({
      medicineId: MEDICINE_ID,
      date: '2026-03-12',
      time: '08:00',
      elapsed: true,
    })
    expect(view.result.current.today[0].log?.id).toBe(LOG_ID)
    expect(view.result.current.upcoming).toHaveLength(7)
    expect(view.result.current.upcoming[0].date).toBe('2026-03-12')
    expect(view.result.current.upcoming[6].date).toBe('2026-03-18')
    expect(view.result.current.summaries.seven).toEqual({
      days: 7,
      elapsed: 7,
      taken: 1,
      skipped: 1,
      unlogged: 5,
      percentage: 14,
    })
    expect(view.result.current.summaries.thirty).toEqual({
      days: 30,
      elapsed: 30,
      taken: 1,
      skipped: 1,
      unlogged: 28,
      percentage: 3,
    })
  })

  it('allows only the newest request to commit and ignores a response after unmount', async () => {
    const firstMedicine = deferredResponse()
    const afterUnmount = deferredResponse()
    let medicineCalls = 0

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (requestType(input) === 'medicine_log') return Promise.resolve(jsonResponse([]))
      medicineCalls += 1
      if (medicineCalls === 1) return firstMedicine.promise
      if (medicineCalls === 2) {
        return Promise.resolve(jsonResponse([
          medicineRow(MEDICINE_ID, { name: 'Newest request' }),
        ]))
      }
      return afterUnmount.promise
    })

    const view = renderHook(() => useMedicines())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    await act(async () => {
      await view.result.current.reloadMedicines()
    })
    expect(view.result.current.medicines[0].name).toBe('Newest request')

    firstMedicine.resolve(jsonResponse([
      medicineRow(MEDICINE_ID, { name: 'Stale request' }),
    ]))
    await act(async () => {
      await Promise.resolve()
    })
    expect(view.result.current.medicines[0].name).toBe('Newest request')

    let pendingReload!: Promise<void>
    act(() => {
      pendingReload = view.result.current.reloadMedicines()
    })
    await waitFor(() => expect(medicineCalls).toBe(3))
    const lastConfirmed = view.result.current.medicines

    view.unmount()
    afterUnmount.resolve(jsonResponse([
      medicineRow(MEDICINE_ID, { name: 'After unmount' }),
    ]))
    await pendingReload

    expect(view.result.current.medicines).toBe(lastConfirmed)
    expect(view.result.current.medicines[0].name).toBe('Newest request')
  })
})

describe('useMedicines history ranges and Local_Day rollover', () => {
  it('merges older history by id, keeps the rolling window, and never requests a future-only range', async () => {
    const olderLogId = '123e4567-e89b-12d3-a456-426614174105'
    const initialLog = logRow(LOG_ID)
    const olderLog = logRow(
      olderLogId,
      { status: 'skipped', loggedAt: '2026-01-15T08:00:00.000Z' },
      {
        date: '2026-01-15',
        clientId: scheduledClientId(MEDICINE_ID, '2026-01-15', '08:00'),
        createdAt: '2026-01-15T08:00:01.000Z',
        updatedAt: '2026-01-15T08:00:01.000Z',
      },
    )
    const correctedOlderLog = logRow(
      olderLogId,
      { status: 'taken', loggedAt: '2026-01-15T09:00:00.000Z' },
      {
        date: '2026-01-15',
        clientId: scheduledClientId(MEDICINE_ID, '2026-01-15', '08:00'),
        createdAt: '2026-01-15T08:00:01.000Z',
        updatedAt: '2026-01-16T09:00:00.000Z',
      },
    )
    const logResponses = [
      jsonResponse([initialLog]),
      jsonResponse([olderLog]),
      jsonResponse([correctedOlderLog]),
    ]

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (requestType(input) === 'medicine') {
        return Promise.resolve(jsonResponse([medicineRow(MEDICINE_ID)]))
      }
      const response = logResponses.shift()
      if (!response) throw new Error('Unexpected medicine-log request')
      return Promise.resolve(response)
    })

    const view = renderHook(() => useMedicines())
    await waitUntilSettled(view.result)

    await act(async () => {
      await view.result.current.loadHistory('2026-01-01', '2026-01-31')
      await view.result.current.loadHistory('2026-01-01', '2026-01-31')
    })

    expect(view.result.current.logs).toHaveLength(2)
    expect(view.result.current.logs.find(({ id }) => id === LOG_ID)).toBeDefined()
    expect(view.result.current.logs.find(({ id }) => id === olderLogId)?.status).toBe('taken')
    expect([...view.result.current.history.keys()]).toEqual(['2026-03-12', '2026-01-15'])

    const beforeFutureRange = fetchMock.mock.calls.length
    await act(async () => {
      await view.result.current.loadHistory('2026-03-13', '2026-03-20')
    })
    expect(fetchMock).toHaveBeenCalledTimes(beforeFutureRange)

    const historyUrls = fetchMock.mock.calls
      .map(([input]) => requestUrl(input))
      .filter((url) => url.includes('/api/records/medicine_log?from=2026-01-01'))
    expect(historyUrls).toHaveLength(2)
    expect(historyUrls.every((url) => new URL(url, 'https://bloomly.test').searchParams.get('to') === '2026-01-31'))
      .toBe(true)
  })

  it('targets next local midnight, refreshes the rolling range, and preserves merged older history', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    vi.setSystemTime(new Date(2026, 2, 12, 23, 59, 30, 0))
    setVisibility('visible')

    const olderLogId = '123e4567-e89b-12d3-a456-426614174106'
    const nextDayLogId = '123e4567-e89b-12d3-a456-426614174107'
    const initialLog = logRow(LOG_ID)
    const olderLog = logRow(
      olderLogId,
      { loggedAt: '2026-01-10T08:00:00.000Z' },
      {
        date: '2026-01-10',
        clientId: scheduledClientId(MEDICINE_ID, '2026-01-10', '08:00'),
        createdAt: '2026-01-10T08:00:01.000Z',
        updatedAt: '2026-01-10T08:00:01.000Z',
      },
    )
    const nextDayLog = logRow(
      nextDayLogId,
      { loggedAt: '2026-03-12T12:00:00.000Z' },
      {
        date: '2026-03-13',
        clientId: scheduledClientId(MEDICINE_ID, '2026-03-13', '08:00'),
        createdAt: '2026-03-12T12:00:01.000Z',
        updatedAt: '2026-03-12T12:00:01.000Z',
      },
    )

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (requestType(input) === 'medicine') {
        return Promise.resolve(jsonResponse([medicineRow(MEDICINE_ID)]))
      }
      const url = new URL(requestUrl(input), 'https://bloomly.test')
      if (url.searchParams.get('from') === '2026-01-01') {
        return Promise.resolve(jsonResponse([olderLog]))
      }
      if (url.searchParams.get('to') === '2026-03-13') {
        return Promise.resolve(jsonResponse([nextDayLog]))
      }
      return Promise.resolve(jsonResponse([initialLog]))
    })

    const view = renderHook(() => useMedicines())
    await settleFakeTimers()
    expect(view.result.current.loading).toBe(false)

    await act(async () => {
      await view.result.current.loadHistory('2026-01-01', '2026-01-31')
    })
    expect(vi.getTimerCount()).toBe(2)
    expect(view.result.current.today[0]?.date).toBe('2026-03-12')

    await settleFakeTimers(30_000)

    expect(view.result.current.today[0]?.date).toBe('2026-03-13')
    expect(view.result.current.logs.map(({ id }) => id)).toEqual(
      expect.arrayContaining([LOG_ID, olderLogId, nextDayLogId]),
    )
    expect([...view.result.current.history.keys()]).toContain('2026-01-10')

    const rolloverRequest = fetchMock.mock.calls
      .map(([input]) => requestUrl(input))
      .find((url) => url.includes('/api/records/medicine_log?from=2026-02-12'))
    expect(rolloverRequest).toBeDefined()
    expect(new URL(rolloverRequest!, 'https://bloomly.test').searchParams.get('to'))
      .toBe('2026-03-13')
    expect(vi.getTimerCount()).toBe(2)

    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the 60-second guard after a clock jump and recomputes immediately when visible', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    vi.setSystemTime(NOW)
    setVisibility('visible')

    fetchMock.mockImplementation((input: RequestInfo | URL) => Promise.resolve(jsonResponse(
      requestType(input) === 'medicine' ? [medicineRow(MEDICINE_ID)] : [],
    )))

    const guarded = renderHook(() => useMedicines())
    await settleFakeTimers()
    expect(guarded.result.current.today[0]?.date).toBe('2026-03-12')

    vi.setSystemTime(new Date(2026, 2, 13, 12, 0, 0, 0))
    await settleFakeTimers(MEDICINE_ROLLOVER_GUARD_MS - 1)
    expect(guarded.result.current.today[0]?.date).toBe('2026-03-12')

    await settleFakeTimers(1)
    expect(guarded.result.current.today[0]?.date).toBe('2026-03-13')
    expect(fetchMock.mock.calls.some(([input]) => {
      const url = new URL(requestUrl(input), 'https://bloomly.test')
      return url.pathname.endsWith('/medicine_log')
        && url.searchParams.get('from') === '2026-02-12'
        && url.searchParams.get('to') === '2026-03-13'
    })).toBe(true)
    guarded.unmount()
    expect(vi.getTimerCount()).toBe(0)

    fetchMock.mockClear()
    vi.setSystemTime(NOW)
    const visible = renderHook(() => useMedicines())
    await settleFakeTimers()
    expect(visible.result.current.today[0]?.date).toBe('2026-03-12')

    vi.setSystemTime(new Date(2026, 2, 13, 6, 0, 0, 0))
    act(() => setVisibility('visible'))
    expect(visible.result.current.today[0]?.date).toBe('2026-03-13')
    await settleFakeTimers()
    expect(fetchMock.mock.calls.filter(([input]) => requestType(input) === 'medicine_log'))
      .toHaveLength(2)

    visible.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useMedicines history-page failures', () => {
  it('clamps a page that reaches past today, keeps confirmed rows when it fails, and merges its retry by id', async () => {
    const olderLogId = '123e4567-e89b-12d3-a456-426614174108'
    const rollingLog = logRow(LOG_ID)
    const olderLog = logRow(
      olderLogId,
      { status: 'skipped', loggedAt: '2026-01-25T08:00:00.000Z' },
      {
        date: '2026-01-25',
        clientId: scheduledClientId(MEDICINE_ID, '2026-01-25', '08:00'),
        createdAt: '2026-01-25T08:00:01.000Z',
        updatedAt: '2026-01-25T08:00:01.000Z',
      },
    )
    const pageResponses = [
      jsonResponse({ error: 'history storage details must not escape' }, 503),
      // The retried page overlaps the rolling window, so the same row arrives twice.
      jsonResponse([rollingLog, olderLog]),
    ]
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (requestType(input) === 'medicine') {
        return Promise.resolve(jsonResponse([medicineRow(MEDICINE_ID)]))
      }
      const url = new URL(requestUrl(input), 'https://bloomly.test')
      if (url.searchParams.get('from') === '2026-02-11') {
        return Promise.resolve(jsonResponse([rollingLog]))
      }
      const response = pageResponses.shift()
      if (!response) throw new Error(`Unexpected medicine-log request: ${url.search}`)
      return Promise.resolve(response)
    })

    const view = renderHook(() => useMedicines())
    await waitUntilSettled(view.result)
    const confirmedMedicines = view.result.current.medicines
    const confirmedLogs = view.result.current.logs
    expect(confirmedLogs.map(({ id }) => id)).toEqual([LOG_ID])

    await act(async () => {
      await view.result.current.loadHistory('2026-01-20', '2026-04-30')
    })

    // A failed page keeps every confirmed row and shows the retry state, never the empty state.
    expect(view.result.current.logs).toEqual(confirmedLogs)
    expect(view.result.current.medicines).toEqual(confirmedMedicines)
    expect(view.result.current.medicinesError).toBeNull()
    expect(view.result.current.logsError).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.error).toBe(MEDICINE_LOGS_LOAD_ERROR)
    expect(view.result.current.loading).toBe(false)
    expect(view.result.current.empty).toBe(false)

    await act(async () => {
      await view.result.current.loadHistory('2026-01-20', '2026-04-30')
    })

    expect(view.result.current.logsError).toBeNull()
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.logs.map(({ id }) => id).sort()).toEqual([LOG_ID, olderLogId].sort())
    expect([...view.result.current.history.keys()]).toEqual(['2026-03-12', '2026-01-25'])

    const logQueries = fetchMock.mock.calls
      .map(([input]) => new URL(requestUrl(input), 'https://bloomly.test'))
      .filter(({ pathname }) => pathname === '/api/records/medicine_log')
      .map(({ searchParams }) => [searchParams.get('from'), searchParams.get('to')])
    expect(logQueries).toEqual([
      ['2026-02-11', '2026-03-12'],
      ['2026-01-20', '2026-03-12'],
      ['2026-01-20', '2026-03-12'],
    ])
    expect(fetchMock.mock.calls.every(([, init]) => methodOf(init) === 'GET')).toBe(true)
  })
})

describe('useMedicines mount-only reads and unmount cleanup', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    vi.setSystemTime(NOW)
    setVisibility('visible')
  })

  it.each([
    {
      label: 'a structured profile with confirmed records',
      profile: { onboardingCompleted: true, structuredMedicines: true, medicines: ['Legacy name'] },
      medicineRows: [medicineRow(MEDICINE_ID)],
      logRows: [logRow(LOG_ID)],
      structuredMode: true,
    },
    {
      label: 'a legacy profile before structured setup',
      profile: { onboardingCompleted: true, medicines: ['Vitamin D', 'Iron'] },
      medicineRows: [],
      logRows: [],
      structuredMode: false,
    },
  ])('issues only reads on mount, guard ticks, visibility, and rollover for $label', async ({
    profile,
    medicineRows,
    logRows,
    structuredMode,
  }) => {
    // A signed-in user makes the profile patch available, so any write would be observable.
    const storedUser = JSON.stringify({
      id: 'user-1',
      email: 'loading@example.com',
      name: 'Loading Test',
      profile,
    })
    localStorage.setItem('bloomly.user', storedUser)
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (methodOf(init) !== 'GET') {
        return Promise.resolve(jsonResponse({ error: 'Unexpected write' }, 500))
      }
      return Promise.resolve(jsonResponse(requestType(input) === 'medicine' ? medicineRows : logRows))
    })
    const wrapper = ({ children }: PropsWithChildren) => <AuthProvider>{children}</AuthProvider>

    const view = renderHook(() => useMedicines(), { wrapper })
    await settleFakeTimers()

    expect(view.result.current.loading).toBe(false)
    expect(view.result.current.error).toBeNull()
    expect(view.result.current.medicines).toHaveLength(medicineRows.length)
    expect(view.result.current.structuredMode).toBe(structuredMode)
    expect(view.result.current.structuredModeSaving).toBe(false)
    expect(view.result.current.structuredModeError).toBeNull()
    const initialReads = [
      'GET /api/records/medicine',
      'GET /api/records/medicine_log?from=2026-02-11&to=2026-03-12',
    ]
    expect(requestLines()).toEqual(initialReads)

    // Same-day guard ticks and visibility checks recompute locally without another request.
    await settleFakeTimers(MEDICINE_ROLLOVER_GUARD_MS)
    act(() => setVisibility('visible'))
    await settleFakeTimers()
    expect(requestLines()).toEqual(initialReads)

    // Crossing a Local_Day refreshes the rolling window with one read and still writes nothing.
    vi.setSystemTime(new Date(2026, 2, 13, 6, 0, 0, 0))
    act(() => setVisibility('visible'))
    await settleFakeTimers()
    expect(view.result.current.loading).toBe(false)
    expect(requestLines()).toEqual([
      ...initialReads,
      'GET /api/records/medicine_log?from=2026-02-12&to=2026-03-13',
    ])
    expect(localStorage.getItem('bloomly.user')).toBe(storedUser)

    view.unmount()
  })

  it('removes its visibility listener on unmount and starts no request afterwards', async () => {
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    fetchMock.mockImplementation((input: RequestInfo | URL) => Promise.resolve(jsonResponse(
      requestType(input) === 'medicine' ? [medicineRow(MEDICINE_ID)] : [],
    )))

    const view = renderHook(() => useMedicines())
    await settleFakeTimers()
    expect(view.result.current.loading).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const added = visibilityListeners(addListener)
    expect(added).toHaveLength(1)
    expect(visibilityListeners(removeListener)).toHaveLength(0)

    const stale = view.result.current
    view.unmount()

    const removed = visibilityListeners(removeListener)
    expect(removed).toHaveLength(1)
    expect(removed[0]).toBe(added[0])
    expect(vi.getTimerCount()).toBe(0)

    // Neither a later day change nor a retained callback can start work for the unmounted hook.
    fetchMock.mockClear()
    vi.setSystemTime(new Date(2026, 2, 13, 6, 0, 0, 0))
    setVisibility('visible')
    await settleFakeTimers(MEDICINE_ROLLOVER_GUARD_MS)
    await stale.reload()
    await stale.reloadLogs()
    await stale.loadHistory('2026-01-01', '2026-01-31')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
