import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import {
  HOME_MEDICINE_MARK_ERROR,
  HOME_MEDICINE_UNDO_ERROR,
  HOME_MEDICINES_SETUP_LINK,
  useHomeMedicines,
} from '../lib/hooks/useHomeMedicines'
import {
  scheduledClientId,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

type RecordType = 'medicine' | 'medicine_log' | 'med_log'

interface ApiCall {
  method: string
  url: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

interface FakeControls {
  failNextPost: number
  failNextPut: number
  failNextDelete: number
}

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const EXPECTED_CLIENT_ID = scheduledClientId(MEDICINE_ID, TODAY, '08:00')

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

const callHeaders = (init?: RequestInit): Record<string, string> =>
  Object.fromEntries(new Headers(init?.headers).entries())

const callPath = (call: ApiCall): string =>
  new URL(call.url, 'https://bloomly.test').pathname

const callLabel = (call: ApiCall): string => `${call.method} ${callPath(call)}`

const recordType = (url: string): RecordType | null => {
  const match = /\/api\/records\/(medicine_log|medicine|med_log)(?:[/?]|$)/.exec(url)
  return (match?.[1] as RecordType | undefined) ?? null
}

const medicineRow = (
  data: Partial<MedicineData> = {},
  envelope: Partial<RecordView<MedicineData>> = {},
): RecordView<MedicineData> => ({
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
    ...data,
  },
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  ...envelope,
})

const logRow = (
  data: Partial<MedicineLogData> = {},
  envelope: Partial<RecordView<MedicineLogData>> = {},
): RecordView<MedicineLogData> => ({
  id: LOG_ID,
  type: 'medicine_log',
  clientId: EXPECTED_CLIENT_ID,
  date: TODAY,
  data: {
    medicineId: MEDICINE_ID,
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: NOW.toISOString(),
    ...data,
  },
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  ...envelope,
})

function fakeApi(
  medicines: RecordView<MedicineData>[] = [],
  initialLogs: RecordView<MedicineLogData>[] = [],
) {
  const calls: ApiCall[] = []
  const logs = initialLogs.map((log) => structuredClone(log))
  const controls: FakeControls = {
    failNextPost: 0,
    failNextPut: 0,
    failNextDelete: 0,
  }

  const fetchMock = vi.fn(async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, url, body, headers: callHeaders(init) })

    const type = recordType(url)
    if (type === null) return jsonResponse({ error: 'Unexpected request' }, 404)
    if (type === 'med_log') return jsonResponse({ error: 'Legacy med_log must not be used' }, 500)

    if (method === 'GET') {
      if (type === 'medicine') return jsonResponse(medicines)
      const parsed = new URL(url, 'https://bloomly.test')
      const from = parsed.searchParams.get('from')
      const to = parsed.searchParams.get('to')
      return jsonResponse(logs.filter((log) =>
        (from === null || log.date! >= from) && (to === null || log.date! <= to)))
    }

    if (type !== 'medicine_log') {
      return jsonResponse({ error: 'Home must not write medicine records' }, 500)
    }

    if (method === 'POST') {
      if (controls.failNextPost > 0) {
        controls.failNextPost -= 1
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      const existing = logs.find((log) => log.clientId === body?.clientId)
      if (existing) return jsonResponse(existing)

      const created = logRow(body?.data as Partial<MedicineLogData>, {
        clientId: String(body?.clientId ?? ''),
        date: String(body?.date ?? TODAY),
      })
      logs.push(created)
      return jsonResponse(created)
    }

    const idMatch = /\/api\/records\/medicine_log\/([^?]+)/.exec(url)
    const id = idMatch?.[1]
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
  return { calls, controls, fetchMock, logs }
}

function mountHook(profile: Record<string, unknown> = {}) {
  localStorage.setItem('bloomly.token', 'home-medicines-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify({
    id: 'user-1',
    email: 'home@example.com',
    name: 'Home User',
    profile: { onboardingCompleted: true, ...profile },
  }))

  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthProvider>{children}</AuthProvider>
  )
  return renderHook(() => useHomeMedicines(), { wrapper })
}

const waitUntilLoaded = (result: { current: ReturnType<typeof useHomeMedicines> }) =>
  waitFor(() => expect(result.current.loading).toBe(false))

const writeCalls = (calls: readonly ApiCall[]): ApiCall[] =>
  calls.filter((call) => call.method !== 'GET')

const expectNoLegacyMedLog = (calls: readonly ApiCall[]) => {
  expect(calls.some((call) => recordType(call.url) === 'med_log')).toBe(false)
}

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

describe('useHomeMedicines source boundary', () => {
  it('recovers structured mode from a medicine record when the profile flag is stale without patching on mount', async () => {
    const api = fakeApi([medicineRow()])
    const view = mountHook({
      structuredMedicines: false,
      medicines: ['Legacy fallback must stay hidden'],
    })

    await waitUntilLoaded(view.result)

    expect(view.result.current.mode).toBe('structured')
    expect(view.result.current.effectiveStructuredMode).toBe(true)
    expect(view.result.current.structuredEmpty).toBe(false)
    expect(view.result.current.legacyNames).toEqual([])
    expect(view.result.current.setupLink).toBeNull()
    expect(view.result.current.today).toHaveLength(1)
    expect(view.result.current.today[0]).toMatchObject({
      key: EXPECTED_CLIENT_ID,
      medicineId: MEDICINE_ID,
      date: TODAY,
      time: '08:00',
      log: null,
    })

    expect(api.calls.map(callLabel)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
    ])
    const logRequest = new URL(api.calls[1].url, 'https://bloomly.test')
    expect(logRequest.searchParams.get('from')).toBe(TODAY)
    expect(logRequest.searchParams.get('to')).toBe(TODAY)
    expect(writeCalls(api.calls)).toEqual([])
    expect(api.calls.some((call) => call.url.includes('/api/me/profile'))).toBe(false)
    expectNoLegacyMedLog(api.calls)

    const storedUser = JSON.parse(localStorage.getItem('bloomly.user') ?? '{}') as {
      profile?: { structuredMedicines?: boolean }
    }
    expect(storedUser.profile?.structuredMedicines).toBe(false)
  })

  it('returns distinct normalized legacy names and the setup/import link as a read-only fallback', async () => {
    const api = fakeApi()
    const view = mountHook({
      structuredMedicines: false,
      medicines: [
        '  Aspirin  ',
        'aspirin',
        'ASPIRIN',
        'Vitamin   D',
        ' vitamin d ',
        '   ',
      ],
    })

    await waitUntilLoaded(view.result)

    expect(view.result.current.mode).toBe('legacy')
    expect(view.result.current.effectiveStructuredMode).toBe(false)
    expect(view.result.current.legacyNames).toEqual(['Aspirin', 'Vitamin   D'])
    expect(view.result.current.setupLink).toEqual(HOME_MEDICINES_SETUP_LINK)
    expect(view.result.current.setupLink).toEqual({
      to: '/health/medicines',
      label: 'Set up or import medicines',
    })
    expect(view.result.current.actions).toBeNull()
    expect(view.result.current.logs).toEqual([])
    expect(view.result.current.today).toEqual([])
    expect(view.result.current.structuredEmpty).toBe(false)

    expect(api.calls.map(callLabel)).toEqual(['GET /api/records/medicine'])
    expect(writeCalls(api.calls)).toEqual([])
    expect(api.calls.some((call) => recordType(call.url) === 'medicine_log')).toBe(false)
    expect(api.calls.some((call) => call.url.includes('/api/me/profile'))).toBe(false)
    expectNoLegacyMedLog(api.calls)
  })

  it('keeps an empty structured state authoritative instead of restoring profile names', async () => {
    const api = fakeApi()
    const view = mountHook({
      structuredMedicines: true,
      medicines: ['Legacy name must not return'],
    })

    await waitUntilLoaded(view.result)

    expect(view.result.current.mode).toBe('structured')
    expect(view.result.current.structuredEmpty).toBe(true)
    expect(view.result.current.medicines).toEqual([])
    expect(view.result.current.logs).toEqual([])
    expect(view.result.current.today).toEqual([])
    expect(view.result.current.legacyNames).toEqual([])
    expect(view.result.current.setupLink).toBeNull()
    expect(view.result.current.actions).not.toBeNull()

    expect(api.calls.map(callLabel)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
    ])
    expect(writeCalls(api.calls)).toEqual([])
    expect(api.calls.some((call) => call.url.includes('/api/me/profile'))).toBe(false)
    expectNoLegacyMedLog(api.calls)
  })
})

describe('useHomeMedicines explicit structured actions', () => {
  it('writes only after taken, skipped, and undo actions using the scheduled client id', async () => {
    const api = fakeApi([medicineRow()])
    const view = mountHook({ structuredMedicines: true })
    await waitUntilLoaded(view.result)

    expect(api.calls.map(callLabel)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
    ])
    expect(writeCalls(api.calls)).toEqual([])

    let taken: Awaited<ReturnType<NonNullable<typeof view.result.current.actions>['markTaken']>> = null
    await act(async () => {
      taken = await view.result.current.actions!.markTaken(view.result.current.today[0])
    })

    expect(taken).toMatchObject({
      clientId: EXPECTED_CLIENT_ID,
      medicineId: MEDICINE_ID,
      scheduledTime: '08:00',
      status: 'taken',
    })
    expect(view.result.current.today[0].log?.status).toBe('taken')
    expect(writeCalls(api.calls).map(callLabel)).toEqual([
      'POST /api/records/medicine_log',
    ])

    const post = writeCalls(api.calls)[0]
    expect(post.body).toMatchObject({
      clientId: EXPECTED_CLIENT_ID,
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
      expect(await view.result.current.actions!.markSkipped(view.result.current.today[0]))
        .toMatchObject({ status: 'skipped', clientId: EXPECTED_CLIENT_ID })
    })

    expect(view.result.current.logs).toHaveLength(1)
    expect(view.result.current.today[0].log).toMatchObject({
      id: LOG_ID,
      clientId: EXPECTED_CLIENT_ID,
      status: 'skipped',
    })
    expect(writeCalls(api.calls).map(callLabel)).toEqual([
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${LOG_ID}`,
    ])
    expect(writeCalls(api.calls)[1].body).toMatchObject({
      date: TODAY,
      data: {
        medicineId: MEDICINE_ID,
        scheduledTime: '08:00',
        status: 'skipped',
      },
    })

    await act(async () => {
      expect(await view.result.current.actions!.undo(view.result.current.today[0].log!)).toBe(true)
    })

    expect(view.result.current.logs).toEqual([])
    expect(view.result.current.today[0].log).toBeNull()
    expect(api.calls.map(callLabel)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${LOG_ID}`,
      `DELETE /api/records/medicine_log/${LOG_ID}`,
    ])
    expect(api.logs).toEqual([])
    expect(api.calls.some((call) => call.url.includes('/api/me/profile'))).toBe(false)
    expectNoLegacyMedLog(api.calls)
  })

  it('rolls back failed mark and undo requests to the last confirmed occurrence state', async () => {
    const api = fakeApi([medicineRow()], [logRow()])
    const view = mountHook({ structuredMedicines: true })
    await waitUntilLoaded(view.result)

    expect(view.result.current.today[0].log).toMatchObject({
      id: LOG_ID,
      clientId: EXPECTED_CLIENT_ID,
      status: 'taken',
    })
    expect(writeCalls(api.calls)).toEqual([])

    api.controls.failNextPut = 1
    await act(async () => {
      expect(await view.result.current.actions!.markSkipped(view.result.current.today[0]))
        .toBeNull()
    })

    expect(view.result.current.actionError).toBe(HOME_MEDICINE_MARK_ERROR)
    expect(view.result.current.logs).toHaveLength(1)
    expect(view.result.current.today[0].log).toMatchObject({
      id: LOG_ID,
      clientId: EXPECTED_CLIENT_ID,
      status: 'taken',
    })
    expect(api.logs[0].data.status).toBe('taken')

    api.controls.failNextDelete = 1
    await act(async () => {
      expect(await view.result.current.actions!.undo(view.result.current.today[0].log!)).toBe(false)
    })

    expect(view.result.current.actionError).toBe(HOME_MEDICINE_UNDO_ERROR)
    expect(view.result.current.logs).toHaveLength(1)
    expect(view.result.current.today[0].log).toMatchObject({
      id: LOG_ID,
      clientId: EXPECTED_CLIENT_ID,
      status: 'taken',
    })
    expect(api.logs).toHaveLength(1)
    expect(api.calls.map(callLabel)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
      `PUT /api/records/medicine_log/${LOG_ID}`,
      `DELETE /api/records/medicine_log/${LOG_ID}`,
    ])
    expect(api.calls.some((call) => call.url.includes('/api/me/profile'))).toBe(false)
    expectNoLegacyMedLog(api.calls)
  })
})
