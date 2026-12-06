import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICINE_LOG_ACTION_ERRORS,
  useMedicines,
} from '../lib/hooks/useMedicines'
import {
  CARE_REACTION_LINES,
  scheduledClientId,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

interface ApiCall {
  method: string
  url: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

interface FakeOptions {
  initialLogs?: RecordView<MedicineLogData>[]
  hideLogsOnFirstList?: boolean
}

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const YESTERDAY = '2026-03-11'
const TOMORROW = '2026-03-13'
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const TODAY_LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const PAST_LOG_ID = '123e4567-e89b-12d3-a456-426614174102'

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

const requestHeaders = (init?: RequestInit): Record<string, string> =>
  Object.fromEntries(new Headers(init?.headers).entries())

const medicineRow = (): RecordView<MedicineData> => ({
  id: MEDICINE_ID,
  type: 'medicine',
  clientId: `medicine-${MEDICINE_ID}`,
  date: null,
  data: {
    name: 'Morning routine',
    kind: 'medicine',
    scheduleMode: 'scheduled',
    times: ['08:00'],
    status: 'active',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const logRow = (
  id: string,
  date: string,
  data: Partial<MedicineLogData> = {},
): RecordView<MedicineLogData> => ({
  id,
  type: 'medicine_log',
  clientId: scheduledClientId(MEDICINE_ID, date as `${number}-${number}-${number}`, '08:00'),
  date,
  data: {
    medicineId: MEDICINE_ID,
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: '2026-03-10T08:05:00.000Z',
    ...data,
  },
  createdAt: `${date}T08:05:01.000Z`,
  updatedAt: `${date}T08:05:01.000Z`,
})

function fakeApi(options: FakeOptions = {}) {
  const calls: ApiCall[] = []
  const logs = (options.initialLogs ?? []).map((log) => structuredClone(log))
  const controls = {
    failNextPost: 0,
    failNextPut: 0,
    failNextDelete: 0,
  }
  let logListCount = 0

  const fetchMock = vi.fn(async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = requestUrl(input)
    const parsed = new URL(url, 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, url, body, headers: requestHeaders(init) })

    if (parsed.pathname === '/api/records/medicine' && method === 'GET') {
      return jsonResponse([medicineRow()])
    }

    if (parsed.pathname === '/api/records/medicine_log' && method === 'GET') {
      logListCount += 1
      if (options.hideLogsOnFirstList && logListCount === 1) return jsonResponse([])
      const from = parsed.searchParams.get('from')
      const to = parsed.searchParams.get('to')
      return jsonResponse(logs.filter((log) =>
        (from === null || log.date! >= from) && (to === null || log.date! <= to)))
    }

    if (parsed.pathname === '/api/records/medicine_log' && method === 'POST') {
      if (controls.failNextPost > 0) {
        controls.failNextPost -= 1
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      const existing = logs.find((log) => log.clientId === body?.clientId)
      if (existing) return jsonResponse(existing)

      const created: RecordView<MedicineLogData> = {
        id: TODAY_LOG_ID,
        type: 'medicine_log',
        clientId: String(body?.clientId ?? ''),
        date: String(body?.date ?? ''),
        data: structuredClone(body?.data ?? {}) as unknown as MedicineLogData,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }
      logs.push(created)
      return jsonResponse(created)
    }

    const idMatch = /^\/api\/records\/medicine_log\/([^/]+)$/.exec(parsed.pathname)
    if (!idMatch) return jsonResponse({ error: 'Unexpected request' }, 404)
    const id = decodeURIComponent(idMatch[1])
    const index = logs.findIndex((log) => log.id === id)
    if (index < 0) return jsonResponse({ error: 'missing' }, 404)

    if (method === 'PUT') {
      if (controls.failNextPut > 0) {
        controls.failNextPut -= 1
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      logs[index] = {
        ...logs[index],
        date: String(body?.date ?? logs[index].date),
        data: structuredClone(body?.data ?? {}) as unknown as MedicineLogData,
        updatedAt: new Date(NOW.getTime() + 60_000).toISOString(),
      }
      return jsonResponse(logs[index])
    }

    if (method === 'DELETE') {
      if (controls.failNextDelete > 0) {
        controls.failNextDelete -= 1
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      logs.splice(index, 1)
      return new Response(null, { status: 204 })
    }

    return jsonResponse({ error: 'Unexpected method' }, 405)
  })

  vi.stubGlobal('fetch', fetchMock)
  return { calls, controls, logs }
}

const writeCalls = (calls: readonly ApiCall[]): ApiCall[] =>
  calls.filter((call) => call.method !== 'GET')

const callPath = (call: ApiCall): string =>
  new URL(call.url, 'https://bloomly.test').pathname

function mountHook() {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
  )
  const view = renderHook(() => useMedicines(), { wrapper })
  return { ...view, react }
}

const waitUntilLoaded = (result: { current: ReturnType<typeof useMedicines> }) =>
  waitFor(() => expect(result.current.loading).toBe(false))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  localStorage.setItem('bloomly.token', 'scheduled-log-test-token')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useMedicines scheduled Medicine_Log actions', () => {
  it('POSTs a new taken mark, PUTs the same occurrence, and DELETEs undo with one taken reaction', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const occurrence = view.result.current.today[0]
    const expectedClientId = scheduledClientId(MEDICINE_ID, TODAY, '08:00')

    await act(async () => {
      expect(await view.result.current.mark(occurrence, 'taken')).toMatchObject({
        id: TODAY_LOG_ID,
        clientId: expectedClientId,
        status: 'taken',
      })
    })

    expect(view.result.current.today[0].log).toMatchObject({
      id: TODAY_LOG_ID,
      clientId: expectedClientId,
      status: 'taken',
    })
    expect(view.react).toHaveBeenCalledTimes(1)
    expect(view.react).toHaveBeenCalledWith('happy', { line: CARE_REACTION_LINES.taken })

    const post = writeCalls(api.calls)[0]
    expect(post.method).toBe('POST')
    expect(post.body).toMatchObject({
      clientId: expectedClientId,
      date: TODAY,
      data: {
        medicineId: MEDICINE_ID,
        scheduledTime: '08:00',
        status: 'taken',
      },
    })
    expect(post.headers['x-bloomly-utc-offset-minutes'])
      .toBe(String(-NOW.getTimezoneOffset()))

    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'skipped'))
        .toMatchObject({ id: TODAY_LOG_ID, status: 'skipped' })
    })

    expect(view.result.current.logs).toHaveLength(1)
    expect(view.result.current.today[0].log?.status).toBe('skipped')
    expect(view.react).toHaveBeenCalledTimes(1)
    const put = writeCalls(api.calls)[1]
    expect(`${put.method} ${callPath(put)}`).toBe(`PUT /api/records/medicine_log/${TODAY_LOG_ID}`)
    expect(put.headers['x-bloomly-utc-offset-minutes'])
      .toBe(String(-NOW.getTimezoneOffset()))

    await act(async () => {
      expect(await view.result.current.undo(view.result.current.today[0].log!)).toBe(true)
    })

    expect(view.result.current.logs).toEqual([])
    expect(view.result.current.today[0].log).toBeNull()
    expect(view.react).toHaveBeenCalledTimes(1)
    expect(writeCalls(api.calls).map((call) => `${call.method} ${callPath(call)}`)).toEqual([
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${TODAY_LOG_ID}`,
      `DELETE /api/records/medicine_log/${TODAY_LOG_ID}`,
    ])
  })

  it('reconciles an idempotent POST response through the returned record id before reacting', async () => {
    const existing = logRow(TODAY_LOG_ID, TODAY, {
      status: 'skipped',
      loggedAt: '2026-03-10T08:05:00.000Z',
      note: 'Keep this note',
    })
    const api = fakeApi({ initialLogs: [existing], hideLogsOnFirstList: true })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    expect(view.result.current.today[0].log).toBeNull()
    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'taken'))
        .toMatchObject({ id: TODAY_LOG_ID, status: 'taken', note: 'Keep this note' })
    })

    expect(view.result.current.logs).toHaveLength(1)
    expect(view.result.current.today[0].log).toMatchObject({
      id: TODAY_LOG_ID,
      status: 'taken',
      note: 'Keep this note',
    })
    expect(writeCalls(api.calls).map((call) => `${call.method} ${callPath(call)}`)).toEqual([
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${TODAY_LOG_ID}`,
    ])
    expect(writeCalls(api.calls)[1].body).toMatchObject({
      date: TODAY,
      data: { status: 'taken', note: 'Keep this note' },
    })
    expect(writeCalls(api.calls).every((call) =>
      call.headers['x-bloomly-utc-offset-minutes'] === String(-NOW.getTimezoneOffset())))
      .toBe(true)
    expect(view.react).toHaveBeenCalledTimes(1)
  })

  it('retains the confirmed occurrence after a failed save and edits a past log by its existing id', async () => {
    const todayLog = logRow(TODAY_LOG_ID, TODAY)
    const pastLog = logRow(PAST_LOG_ID, YESTERDAY)
    const api = fakeApi({ initialLogs: [todayLog, pastLog] })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    api.controls.failNextPut = 1
    await act(async () => {
      expect(await view.result.current.mark(view.result.current.today[0], 'skipped')).toBeNull()
    })

    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.mark)
    expect(view.result.current.today[0].log).toMatchObject({
      id: TODAY_LOG_ID,
      status: 'taken',
    })
    expect(view.result.current.retryState).toMatchObject({ action: 'mark', status: 'skipped' })
    expect(api.logs.find((log) => log.id === TODAY_LOG_ID)?.data.status).toBe('taken')
    expect(view.react).not.toHaveBeenCalled()

    const confirmedPast = view.result.current.logs.find((log) => log.id === PAST_LOG_ID)!
    await act(async () => {
      expect(await view.result.current.editLog(confirmedPast, {
        status: 'skipped',
        note: 'Corrected yesterday',
      })).toMatchObject({
        id: PAST_LOG_ID,
        date: YESTERDAY,
        status: 'skipped',
        note: 'Corrected yesterday',
      })
    })

    expect(view.result.current.logs.find((log) => log.id === PAST_LOG_ID)).toMatchObject({
      status: 'skipped',
      note: 'Corrected yesterday',
    })
    const editCall = writeCalls(api.calls).at(-1)!
    expect(`${editCall.method} ${callPath(editCall)}`)
      .toBe(`PUT /api/records/medicine_log/${PAST_LOG_ID}`)
    expect(editCall.body).toMatchObject({
      date: YESTERDAY,
      data: {
        medicineId: MEDICINE_ID,
        scheduledTime: '08:00',
        status: 'skipped',
        note: 'Corrected yesterday',
      },
    })
    expect(editCall.headers['x-bloomly-utc-offset-minutes'])
      .toBe(String(-NOW.getTimezoneOffset()))
    expect(view.react).not.toHaveBeenCalled()
  })

  it('rejects future occurrence creation without making a write request', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const future = view.result.current.upcoming.find((occurrence) => occurrence.date === TOMORROW)!
    expect(future.log).toBeNull()

    await act(async () => {
      expect(await view.result.current.mark(future, 'taken')).toBeNull()
    })

    expect(view.result.current.actionError).toBe(MEDICINE_LOG_ACTION_ERRORS.future)
    expect(view.result.current.logs).toEqual([])
    expect(writeCalls(api.calls)).toEqual([])
    expect(view.react).not.toHaveBeenCalled()
  })
})
