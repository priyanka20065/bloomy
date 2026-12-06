import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICINE_ACTION_ERRORS,
  MEDICINES_LOAD_ERROR,
  STRUCTURED_MEDICINES_MODE_ERROR,
  useMedicines,
} from '../lib/hooks/useMedicines'
import { scheduledClientId, type ISODate, type MedicineDraft } from '../lib/medicines'
import type { RecordView } from '../lib/records'

interface ApiCall {
  method: string
  path: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

type StoredRow = RecordView<Record<string, unknown>>
type RecordType = 'medicine' | 'medicine_log'
type FailureKey = 'GET medicine' | 'POST medicine' | 'PUT medicine' | 'PATCH profile'
/** `before` fails with no effect; `lost` saves the write and then drops its response. */
type FailureMode = 'before' | 'lost'
type HookResult = { current: ReturnType<typeof useMedicines> }

/** Thursday 2026-03-12 at local noon. */
const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const YESTERDAY = '2026-03-11'
const OFFSET_HEADER = 'x-bloomly-utc-offset-minutes'
const OFFSET = String(-NOW.getTimezoneOffset())
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const TODAY_LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const YESTERDAY_LOG_ID = '123e4567-e89b-12d3-a456-426614174102'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Legacy profile names that every medicine operation must leave unchanged. */
const LEGACY_NAMES = ['Vitamin D', 'Iron']

const SCHEDULED_DRAFT: MedicineDraft = {
  name: 'Morning routine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  startDate: null,
  status: 'active',
}
const AS_NEEDED_DRAFT: MedicineDraft = {
  name: 'Evening tea',
  kind: 'supplement',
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

const medicineRow = (): StoredRow => ({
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

const logRow = (id: string, date: ISODate, minutesAgo: number): StoredRow => ({
  id,
  type: 'medicine_log',
  clientId: scheduledClientId(MEDICINE_ID, date, '08:00'),
  date,
  data: {
    medicineId: MEDICINE_ID,
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: minutesBeforeNow(minutesAgo),
  },
  createdAt: minutesBeforeNow(minutesAgo),
  updatedAt: minutesBeforeNow(minutesAgo),
})

/** In-memory Record and Profile API with user-scoped clientId idempotency. */
function fakeServer(seed: {
  structuredMedicines: boolean
  medicines?: readonly StoredRow[]
  logs?: readonly StoredRow[]
}) {
  const calls: ApiCall[] = []
  const user = {
    id: 'user-1',
    email: 'crud@example.com',
    name: 'Crud User',
    profile: {
      onboardingCompleted: true,
      structuredMedicines: seed.structuredMedicines,
      medicines: [...LEGACY_NAMES],
    } as Record<string, unknown>,
  }
  const stores: Record<RecordType, StoredRow[]> = {
    medicine: structuredClone([...(seed.medicines ?? [])]),
    medicine_log: structuredClone([...(seed.logs ?? [])]),
  }
  const failures = new Map<string, FailureMode[]>()
  let writes = 0

  localStorage.setItem('bloomly.token', 'medicine-crud-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify(user))

  vi.stubGlobal('fetch', vi.fn(async (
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

    const match = /^\/api\/records\/(medicine_log|medicine)(?:\/([^/]+))?$/.exec(url.pathname)
    const resource = url.pathname === '/api/me/profile' ? 'profile' : match?.[1]
    const failure = failures.get(`${method} ${resource}`)?.shift()
    if (failure === 'before') return jsonResponse({ error: 'private server detail' }, 503)

    if (resource === 'profile' && method === 'PATCH' && body) {
      user.profile = { ...user.profile, ...body }
      return jsonResponse(structuredClone(user))
    }
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const type = match[1] as RecordType
    const id = match[2] === undefined ? null : decodeURIComponent(match[2])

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
        id: `123e4567-e89b-12d3-a456-${String(426614175000 + writes)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        createdAt: stamp,
        updatedAt: stamp,
      }
      stores[type].push(row)
      return failure === 'lost'
        ? jsonResponse({ error: 'private server detail' }, 503)
        : jsonResponse(structuredClone(row))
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
  }))

  const writeCalls = () => calls.filter((call) => call.method !== 'GET')
  return {
    user,
    stores,
    writeCalls,
    failNext: (key: FailureKey, mode: FailureMode = 'before') => {
      failures.set(key, [...(failures.get(key) ?? []), mode])
    },
    /** Every attempted write, failed ones included, in request order. */
    writes: () => writeCalls().map((call) => `${call.method} ${call.path}`),
    profilePatches: () => calls.filter((call) => call.method === 'PATCH').map((call) => call.body),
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
  return { ...renderHook(() => useMedicines(), { wrapper }), react }
}

const waitUntilLoaded = (result: HookResult) =>
  waitFor(() => expect(result.current.loading).toBe(false))

const storedProfile = (): Record<string, unknown> | undefined =>
  (JSON.parse(localStorage.getItem('bloomly.user') ?? '{}') as { profile?: Record<string, unknown> })
    .profile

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

describe('useMedicines medicine CRUD', () => {
  it('rejects invalid drafts before any request and keeps each draft for the form', async () => {
    const api = fakeServer({ structuredMedicines: true, medicines: [medicineRow()] })
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const confirmed = view.result.current.medicines

    const attempts: Array<['create' | 'update', MedicineDraft, RegExp]> = [
      ['create', { ...SCHEDULED_DRAFT, name: '   ' }, /^name /],
      ['create', { ...SCHEDULED_DRAFT, times: [] }, /^times /],
      ['update', { ...SCHEDULED_DRAFT, weekdays: [7] }, /^weekdays /],
      ['update', { ...SCHEDULED_DRAFT, startDate: TODAY, endDate: YESTERDAY }, /^endDate /],
    ]
    for (const [action, draft, message] of attempts) {
      await act(async () => {
        expect(action === 'create'
          ? await view.result.current.create(draft)
          : await view.result.current.update(confirmed[0], draft)).toBeNull()
      })
      expect(view.result.current.action).toBe(action)
      expect(view.result.current.actionError).toMatch(message)
      // The form keeps the user's values. Nothing was sent, so nothing is offered for retry.
      expect(view.result.current.failedDraft).toEqual(draft)
      expect(view.result.current.retryState).toBeNull()
    }

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(false)
    })
    expect(api.writes()).toEqual([])
    expect(view.result.current.medicines).toEqual(confirmed)
  })

  it('saves the record before patching only structuredMedicines=true and sends care headers on every medicine write', async () => {
    const api = fakeServer({ structuredMedicines: false })
    const view = mountHook()
    await waitUntilLoaded(view.result)
    expect(view.result.current.structuredMode).toBe(false)

    await act(async () => {
      expect(await view.result.current.create({
        name: '  Evening magnesium ',
        kind: 'supplement',
        scheduleMode: 'scheduled',
        times: ['21:00', '07:30'],
        weekdays: [5, 1],
        startDate: '2026-03-01',
        status: 'active',
        // A stray dose key never reaches the request; the builder emits only documented fields.
        dose: '200 mg',
      } as MedicineDraft)).toMatchObject({ name: 'Evening magnesium' })
    })

    const [post, patch] = api.writeCalls()
    expect(`${post.method} ${post.path}`).toBe('POST /api/records/medicine')
    expect(post.body).toEqual({
      clientId: expect.stringMatching(UUID),
      date: '2026-03-01',
      data: {
        name: 'Evening magnesium',
        kind: 'supplement',
        scheduleMode: 'scheduled',
        times: ['07:30', '21:00'],
        weekdays: [1, 5],
        status: 'active',
      },
    })
    expect(`${patch.method} ${patch.path}`).toBe('PATCH /api/me/profile')
    expect(patch.body).toEqual({ structuredMedicines: true })
    // The offset header belongs to Phase 8 record writes only.
    expect(patch.headers[OFFSET_HEADER]).toBeUndefined()

    const saved = view.result.current.medicines[0]
    const [stored] = api.stores.medicine
    expect(view.result.current.medicines).toHaveLength(1)
    expect(saved).toMatchObject({ id: stored.id, clientId: stored.clientId, createdAt: stored.createdAt })
    expect(view.result.current.structuredMode).toBe(true)

    await act(async () => {
      expect(await view.result.current.update(saved, {
        ...SCHEDULED_DRAFT,
        name: 'Evening magnesium glycinate',
        kind: 'supplement',
        times: ['21:30'],
        startDate: '2026-03-01',
      })).toMatchObject({ id: saved.id, times: ['21:30'] })
    })
    // The saved record, not the draft, is authoritative: weekdays are gone and the stamp is the server's.
    expect(view.result.current.medicines[0]).not.toHaveProperty('weekdays')
    expect(view.result.current.medicines[0].updatedAt).toBe(api.stores.medicine[0].updatedAt)

    // A failed archive keeps the confirmed active record until its retry succeeds.
    api.failNext('PUT medicine')
    await act(async () => {
      expect(await view.result.current.archive(view.result.current.medicines[0])).toBe(false)
    })
    expect(view.result.current.actionError).toBe(MEDICINE_ACTION_ERRORS.archive)
    expect(view.result.current.active.map(({ id }) => id)).toEqual([saved.id])
    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })
    expect(view.result.current.archived.map(({ id }) => id)).toEqual([saved.id])
    expect(view.result.current.upcoming).toEqual([])

    await act(async () => {
      expect(await view.result.current.restore(view.result.current.archived[0])).toBe(true)
    })
    expect(view.result.current.active.map(({ id }) => id)).toEqual([saved.id])
    expect(view.result.current.today.map(({ time }) => time)).toEqual(['21:30'])

    const putPath = `PUT /api/records/medicine/${saved.id}`
    expect(api.writes()).toEqual([
      'POST /api/records/medicine',
      'PATCH /api/me/profile',
      putPath,
      putPath,
      putPath,
      putPath,
    ])
    const puts = api.writeCalls().filter((call) => call.method === 'PUT')
    expect(puts.map((call) => (call.body?.data as { status: string }).status))
      .toEqual(['active', 'archived', 'archived', 'active'])
    expect(puts.at(-1)?.body).toEqual({
      date: '2026-03-01',
      data: {
        name: 'Evening magnesium glycinate',
        kind: 'supplement',
        scheduleMode: 'scheduled',
        times: ['21:30'],
        status: 'active',
      },
    })
    expect([post, ...puts].every((call) => call.headers[OFFSET_HEADER] === OFFSET)).toBe(true)
    expect(api.user.profile.medicines).toEqual(LEGACY_NAMES)
    expect(storedProfile()).toMatchObject({ structuredMedicines: true, medicines: LEGACY_NAMES })
    expect(view.react).not.toHaveBeenCalled()
  })

  it('recalculates occurrences and summaries from the saved schedule while every log is preserved', async () => {
    const api = fakeServer({
      structuredMedicines: true,
      medicines: [medicineRow()],
      logs: [logRow(YESTERDAY_LOG_ID, YESTERDAY, 1_680), logRow(TODAY_LOG_ID, TODAY, 240)],
    })
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const before = view.result.current
    expect(before.today.map(({ time, log }) => [time, log?.id])).toEqual([['08:00', TODAY_LOG_ID]])
    expect(before.upcoming).toHaveLength(7)
    expect(before.summaries.seven).toMatchObject({ elapsed: 7, taken: 2, unlogged: 5, percentage: 29 })

    // Thursdays and Saturdays only, now twice a day.
    const draft: MedicineDraft = { ...SCHEDULED_DRAFT, times: ['20:00', '08:00'], weekdays: [6, 4] }
    api.failNext('PUT medicine')
    await act(async () => {
      expect(await view.result.current.update(before.medicines[0], draft)).toBeNull()
    })
    // The failed save keeps the confirmed schedule authoritative and the draft in memory.
    expect(view.result.current.actionError).toBe(MEDICINE_ACTION_ERRORS.update)
    expect(view.result.current.failedDraft).toEqual(draft)
    expect(view.result.current.retryState).toMatchObject({ action: 'update', draft })
    expect(view.result.current.medicines).toEqual(before.medicines)
    expect(view.result.current.upcoming).toEqual(before.upcoming)

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })
    const after = view.result.current
    expect(after.medicines[0]).toMatchObject({ times: ['08:00', '20:00'], weekdays: [4, 6] })
    expect(after.upcoming.map(({ date, time }) => `${date} ${time}`)).toEqual([
      '2026-03-12 08:00',
      '2026-03-12 20:00',
      '2026-03-14 08:00',
      '2026-03-14 20:00',
    ])
    expect(after.today.map(({ time, log, elapsed }) => [time, log?.id ?? null, elapsed])).toEqual([
      ['08:00', TODAY_LOG_ID, true],
      ['20:00', null, false],
    ])
    // Logs are factual history: Wednesday's log stays although Wednesday left the schedule.
    expect(after.logs).toEqual(before.logs)
    expect([...after.history.keys()]).toEqual([TODAY, YESTERDAY])
    expect(after.summaries.seven).toEqual({
      days: 7,
      elapsed: 3,
      taken: 1,
      skipped: 0,
      unlogged: 2,
      percentage: 33,
    })
    const putPath = `PUT /api/records/medicine/${MEDICINE_ID}`
    expect(api.writes()).toEqual([putPath, putPath])
    expect(api.stores.medicine_log.map(({ id }) => id)).toEqual([YESTERDAY_LOG_ID, TODAY_LOG_ID])
  })

  it('reconciles an idempotent create retry with the existing server record before patching the flag', async () => {
    const api = fakeServer({ structuredMedicines: false })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    // The server saves the medicine, but the response is lost.
    api.failNext('POST medicine', 'lost')
    await act(async () => {
      expect(await view.result.current.create(AS_NEEDED_DRAFT)).toBeNull()
    })
    const [firstPost] = api.writeCalls()
    const clientId = firstPost.body?.clientId
    expect(clientId).toMatch(UUID)
    expect(api.stores.medicine).toHaveLength(1)
    expect(view.result.current.medicines).toEqual([])
    expect(view.result.current.structuredMode).toBe(false)
    expect(view.result.current.actionError).toBe(MEDICINE_ACTION_ERRORS.create)
    expect(view.result.current.failedDraft).toEqual(AS_NEEDED_DRAFT)
    expect(view.result.current.retryState).toEqual({ action: 'create', draft: AS_NEEDED_DRAFT, clientId })
    // No record was confirmed, so the flag is not written yet.
    expect(api.profilePatches()).toEqual([])

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })

    const [stored] = api.stores.medicine
    expect(api.stores.medicine).toHaveLength(1)
    expect(view.result.current.medicines).toEqual([expect.objectContaining({
      id: stored.id,
      clientId,
      name: 'Evening tea',
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
    })])
    expect(api.writeCalls()[1].body).toEqual(firstPost.body)
    expect(api.writes()).toEqual([
      'POST /api/records/medicine',
      'POST /api/records/medicine',
      'PATCH /api/me/profile',
    ])
    expect(api.profilePatches()).toEqual([{ structuredMedicines: true }])
    expect(view.result.current.structuredMode).toBe(true)
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.failedDraft).toBeNull()
    expect(view.result.current.retryState).toBeNull()
  })
})

describe('useMedicines structured-mode recovery', () => {
  it('keeps a saved medicine when the flag patch fails, retries only the patch, and never writes false', async () => {
    const api = fakeServer({ structuredMedicines: false })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    api.failNext('PATCH profile')
    await act(async () => {
      expect(await view.result.current.create(AS_NEEDED_DRAFT)).toMatchObject({ name: 'Evening tea' })
    })
    // The record save succeeded, so the page stays structured and the create is not a failure.
    expect(view.result.current.medicines.map(({ name }) => name)).toEqual(['Evening tea'])
    expect(view.result.current.structuredMode).toBe(true)
    expect(view.result.current.structuredModeError).toBe(STRUCTURED_MEDICINES_MODE_ERROR)
    expect(view.result.current.structuredModeSaving).toBe(false)
    expect(view.result.current.actionError).toBeNull()
    expect(api.user.profile.structuredMedicines).toBe(false)

    // A list reload re-runs the repair effect, but this mount already attempted its patch.
    await act(async () => {
      await view.result.current.reloadMedicines()
    })
    expect(api.profilePatches()).toHaveLength(1)

    await act(async () => {
      expect(await view.result.current.retryStructuredMode()).toBe(true)
    })
    expect(view.result.current.structuredModeError).toBeNull()
    expect(storedProfile()?.structuredMedicines).toBe(true)

    await act(async () => {
      expect(await view.result.current.create({ ...AS_NEEDED_DRAFT, name: 'Night tea' }))
        .not.toBeNull()
    })
    const ids = view.result.current.medicines.map(({ id }) => id)
    expect(ids).toHaveLength(2)
    for (const medicine of [...view.result.current.medicines]) {
      await act(async () => {
        expect(await view.result.current.remove(medicine)).toBe(true)
      })
    }
    // Structured mode outlives the last record; nothing falls back or clears the flag.
    expect(view.result.current.medicines).toEqual([])
    expect(view.result.current.structuredMode).toBe(true)
    await act(async () => {
      expect(await view.result.current.retryStructuredMode()).toBe(true)
    })

    expect(api.writes()).toEqual([
      'POST /api/records/medicine',
      'PATCH /api/me/profile',
      'PATCH /api/me/profile',
      'POST /api/records/medicine',
      ...ids.map((id) => `DELETE /api/records/medicine/${id}`),
    ])
    expect(api.profilePatches()).toEqual([{ structuredMedicines: true }, { structuredMedicines: true }])
    expect(api.user.profile).toMatchObject({ structuredMedicines: true, medicines: LEGACY_NAMES })
  })

  it('repairs a stale flag once after the first successful list load and does not loop after a failure', async () => {
    const api = fakeServer({ structuredMedicines: false, medicines: [medicineRow()] })
    api.failNext('GET medicine')
    const view = mountHook()
    await waitUntilLoaded(view.result)
    // A failed list confirms no record, so no repair is attempted yet.
    expect(view.result.current.medicinesError).toBe(MEDICINES_LOAD_ERROR)
    expect(view.result.current.structuredMode).toBe(false)
    expect(api.profilePatches()).toEqual([])

    api.failNext('PATCH profile')
    await act(async () => {
      await view.result.current.reloadMedicines()
    })
    await waitFor(() => {
      expect(view.result.current.structuredModeError).toBe(STRUCTURED_MEDICINES_MODE_ERROR)
      expect(view.result.current.structuredModeSaving).toBe(false)
    })
    expect(view.result.current.structuredMode).toBe(true)
    expect(view.result.current.medicines.map(({ id }) => id)).toEqual([MEDICINE_ID])

    // Later successful loads re-run the effect, but the automatic repair is one-shot per mount.
    for (let round = 0; round < 2; round += 1) {
      await act(async () => {
        await view.result.current.reload()
      })
    }
    expect(api.profilePatches()).toHaveLength(1)

    await act(async () => {
      expect(await view.result.current.retryStructuredMode()).toBe(true)
    })
    expect(view.result.current.structuredModeError).toBeNull()
    expect(api.writes()).toEqual(['PATCH /api/me/profile', 'PATCH /api/me/profile'])
    expect(api.profilePatches()).toEqual([{ structuredMedicines: true }, { structuredMedicines: true }])
    expect(api.user.profile).toMatchObject({ structuredMedicines: true, medicines: LEGACY_NAMES })
    expect(api.stores.medicine).toHaveLength(1)
  })
})
