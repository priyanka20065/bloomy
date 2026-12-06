import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICINE_IMPORT_ERRORS,
  useMedicines,
  type MedicineImportExecutionReport,
} from '../lib/hooks/useMedicines'
import {
  asNeededClientId,
  configureMedicineImport,
  scheduledClientId,
  type ConfiguredMedicineImport,
  type LegacyMedLog,
  type MedicineData,
  type MedicineImportCandidate,
  type MedicineImportConfiguration,
  type MedicineImportSelection,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

interface ApiCall {
  method: string
  path: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

interface StoredUser {
  id: string
  email: string
  name: string
  profile: Record<string, unknown>
}

type StoredRow = RecordView<Record<string, unknown>>
/** `after-save` stores the row and then loses the response, as a dropped connection would. */
type PostFailure = 'after-save' | null

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const YESTERDAY = '2026-03-11'
const OFFSET = String(-NOW.getTimezoneOffset())
const OFFSET_HEADER = 'x-bloomly-utc-offset-minutes'

const LEGACY_TAKEN_ID = '123e4567-e89b-12d3-a456-426614174301'
const LEGACY_AS_NEEDED_ID = '123e4567-e89b-12d3-a456-426614174302'
const LEGACY_UNMATCHED_ID = '123e4567-e89b-12d3-a456-426614174303'
const LEGACY_BAD_TIME_ID = '123e4567-e89b-12d3-a456-426614174304'
const COLLISION_ONE_ID = '123e4567-e89b-12d3-a456-426614174401'
const COLLISION_TWO_ID = '123e4567-e89b-12d3-a456-426614174402'
const COLLISION_THREE_ID = '123e4567-e89b-12d3-a456-426614174403'
const EXISTING_ID = '123e4567-e89b-12d3-a456-426614174404'

const SCHEDULED_SETUP: MedicineImportConfiguration = {
  kind: 'supplement',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  startDate: null,
  status: 'active',
}
const AS_NEEDED_SETUP: MedicineImportConfiguration = {
  kind: 'medicine',
  scheduleMode: 'as_needed',
  startDate: null,
  status: 'active',
}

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

const medicineRow = (
  id: string,
  clientId: string,
  data: MedicineData,
): RecordView<MedicineData> => ({
  id,
  type: 'medicine',
  clientId,
  date: null,
  data,
  createdAt: '2026-01-05T09:00:00.000Z',
  updatedAt: '2026-01-05T09:00:00.000Z',
})

const legacyRow = (
  id: string,
  data: LegacyMedLog,
  createdAt: string,
): RecordView<LegacyMedLog> => ({
  id,
  type: 'med_log',
  clientId: null,
  date: YESTERDAY,
  data,
  createdAt,
  updatedAt: createdAt,
})

/** In-memory Record and Profile API with user-scoped clientId idempotency. */
function fakeServer(seed: {
  profile: Record<string, unknown>
  medicines?: readonly RecordView<MedicineData>[]
  legacy?: readonly RecordView<LegacyMedLog>[]
}) {
  const calls: ApiCall[] = []
  const user: StoredUser = {
    id: 'user-1',
    email: 'import@example.com',
    name: 'Import User',
    profile: { onboardingCompleted: true, ...structuredClone(seed.profile) },
  }
  const stores = {
    medicine: structuredClone(seed.medicines ?? []) as unknown as StoredRow[],
    medicine_log: [] as StoredRow[],
  }
  const legacy = structuredClone(seed.legacy ?? [])
  /** One entry per upcoming POST of that type; `null` lets that POST succeed. */
  const postFailures = {
    medicine: [] as PostFailure[],
    medicine_log: [] as PostFailure[],
  }
  let createdCount = 0

  localStorage.setItem('bloomly.token', 'medicine-import-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify(user))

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

    if (method === 'GET' && url.pathname === '/api/records/medicine') {
      return jsonResponse(structuredClone(stores.medicine))
    }
    if (method === 'GET' && url.pathname === '/api/records/medicine_log') {
      const from = url.searchParams.get('from') ?? ''
      const to = url.searchParams.get('to') ?? '9999-12-31'
      return jsonResponse(structuredClone(stores.medicine_log.filter((row) =>
        row.date !== null && row.date >= from && row.date <= to)))
    }
    if (method === 'GET' && url.pathname === '/api/records/med_log') {
      return jsonResponse(structuredClone(legacy))
    }

    if (method === 'PATCH' && url.pathname === '/api/me/profile' && body) {
      user.profile = { ...user.profile, ...body }
      return jsonResponse(structuredClone(user))
    }

    const post = /^\/api\/records\/(medicine|medicine_log)$/.exec(url.pathname)
    if (method === 'POST' && post && body) {
      const type = post[1] as keyof typeof stores
      const store = stores[type]
      const failure = postFailures[type].shift() ?? null
      const existing = store.find((row) => row.clientId === body.clientId)
      if (existing) return jsonResponse(structuredClone(existing))

      createdCount += 1
      const row: StoredRow = {
        id: `123e4567-e89b-12d3-a456-${String(426614175000 + createdCount)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }
      store.push(row)
      if (failure === 'after-save') return jsonResponse({ error: 'private server detail' }, 503)
      return jsonResponse(structuredClone(row))
    }

    return jsonResponse({ error: 'Unexpected request' }, 405)
  })

  vi.stubGlobal('fetch', fetchMock)
  return {
    calls,
    user,
    medicines: stores.medicine,
    logs: stores.medicine_log,
    legacy,
    postFailures,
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

type HookResult = { current: ReturnType<typeof useMedicines> }

const waitUntilLoaded = (result: HookResult) =>
  waitFor(() => expect(result.current.loading).toBe(false))

const candidateNamed = (result: HookResult, name: string): MedicineImportCandidate => {
  const candidate = result.current.importPlan.candidates.find((entry) => entry.name === name)
  if (!candidate) throw new Error(`Missing import candidate ${name}`)
  return candidate
}

/** The pure planner owns the deterministic keys; the hook must send exactly these. */
const configured = (
  candidate: MedicineImportCandidate,
  setup: MedicineImportConfiguration,
): ConfiguredMedicineImport => {
  const result = configureMedicineImport(candidate, setup)
  if ('error' in result) throw new Error(result.error)
  return result.data
}

const writeCalls = (calls: readonly ApiCall[]): ApiCall[] =>
  calls.filter((call) => call.method !== 'GET')

const describeWrite = (call: ApiCall): string => {
  const clientId = call.body?.clientId
  return typeof clientId === 'string'
    ? `${call.method} ${call.path} ${clientId}`
    : `${call.method} ${call.path}`
}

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

describe('useMedicines sequential legacy Medicine_Import', () => {
  it('creates configured candidates in profile order, sets structured mode after the first save, then converts eligible legacy logs', async () => {
    const profileNames = ['  Vitamin D ', 'vitamin   d', 'Iron', 'x'.repeat(121), 'Unselected']
    const api = fakeServer({
      profile: { structuredMedicines: false, medicines: profileNames },
      legacy: [
        legacyRow(
          LEGACY_TAKEN_ID,
          { name: 'VITAMIN D', time: '08:00', status: 'taken' },
          '2026-03-11T08:05:00+00:00',
        ),
        legacyRow(
          LEGACY_AS_NEEDED_ID,
          { name: 'iron', time: '21:30', status: 'skipped' },
          '2026-03-11T20:31:00.000Z',
        ),
        legacyRow(
          LEGACY_UNMATCHED_ID,
          { name: 'Unknown remedy', time: '09:00', status: 'taken' },
          '2026-03-11T09:01:00.000Z',
        ),
        legacyRow(
          LEGACY_BAD_TIME_ID,
          { name: 'Vitamin D', time: '25:00', status: 'taken' },
          '2026-03-11T09:02:00.000Z',
        ),
      ],
    })
    const legacyBefore = structuredClone(api.legacy)
    const view = mountHook()
    await waitUntilLoaded(view.result)
    expect(writeCalls(api.calls)).toEqual([])

    const vitamin = candidateNamed(view.result, 'Vitamin D')
    const iron = candidateNamed(view.result, 'Iron')
    const vitaminKeys = configured(vitamin, SCHEDULED_SETUP)
    const ironKeys = configured(iron, AS_NEEDED_SETUP)

    let report: MedicineImportExecutionReport | null = null
    await act(async () => {
      // Deliberately out of order: entries still run one at a time in profile order.
      report = await view.result.current.importLegacy([
        { candidate: iron, draft: AS_NEEDED_SETUP, importLegacyLogs: true },
        { candidate: vitamin, draft: SCHEDULED_SETUP, importLegacyLogs: true },
      ])
    })

    // Skipped: the later duplicate spelling and the unselected name. Not imported: the
    // over-long profile entry, the unmatched legacy name, and the invalid legacy time.
    const expectedReport = {
      created: 2,
      matched: 0,
      skipped: 2,
      notImported: 3,
      convertedLogs: 2,
      incomplete: 0,
    }
    expect(report).toEqual(expectedReport)
    expect(view.result.current.importReport).toEqual(expectedReport)
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()

    const vitaminId = api.medicines.find((row) => row.clientId === vitaminKeys.clientId)?.id ?? ''
    const ironId = api.medicines.find((row) => row.clientId === ironKeys.clientId)?.id ?? ''
    const takenKey = scheduledClientId(vitaminId, YESTERDAY, '08:00')
    const asNeededKey = asNeededClientId(ironId, LEGACY_AS_NEEDED_ID)

    const writes = writeCalls(api.calls)
    expect(writes.map(describeWrite)).toEqual([
      `POST /api/records/medicine ${vitaminKeys.clientId}`,
      'PATCH /api/me/profile',
      `POST /api/records/medicine ${ironKeys.clientId}`,
      `POST /api/records/medicine_log ${takenKey}`,
      `POST /api/records/medicine_log ${asNeededKey}`,
    ])
    const [vitaminPost, profilePatch, ironPost, takenPost, asNeededPost] = writes

    // Only user-chosen setup is sent: no invented start date, weekday, reason, clinician, or note.
    expect(vitaminPost.body).toEqual({
      clientId: vitaminKeys.clientId,
      date: null,
      data: {
        name: 'Vitamin D',
        kind: 'supplement',
        scheduleMode: 'scheduled',
        times: ['08:00'],
        status: 'active',
      },
    })
    expect(ironPost.body).toEqual({
      clientId: ironKeys.clientId,
      date: null,
      data: { name: 'Iron', kind: 'medicine', scheduleMode: 'as_needed', status: 'active' },
    })
    expect(profilePatch.body).toEqual({ structuredMedicines: true })

    // Conversions keep the legacy status and creation instant, normalized to UTC.
    expect(takenPost.body).toEqual({
      clientId: takenKey,
      date: YESTERDAY,
      data: {
        medicineId: vitaminId,
        scheduledTime: '08:00',
        status: 'taken',
        loggedAt: '2026-03-11T08:05:00.000Z',
      },
    })
    expect(asNeededPost.body).toEqual({
      clientId: asNeededKey,
      date: YESTERDAY,
      data: {
        medicineId: ironId,
        scheduledTime: '21:30',
        status: 'skipped',
        loggedAt: '2026-03-11T20:31:00.000Z',
      },
    })
    for (const call of [vitaminPost, ironPost, takenPost, asNeededPost]) {
      expect(call.headers[OFFSET_HEADER]).toBe(OFFSET)
    }

    // Legacy rows are read once, before the first write, and never written.
    const legacyCalls = api.calls.filter((call) => call.path === '/api/records/med_log')
    expect(legacyCalls.map((call) => call.method)).toEqual(['GET'])
    expect(api.calls.indexOf(legacyCalls[0])).toBeLessThan(api.calls.indexOf(vitaminPost))
    expect(api.legacy).toEqual(legacyBefore)

    // The profile array is untouched on the server and in the stored session user.
    expect(api.user.profile.medicines).toEqual(profileNames)
    expect(storedProfile()?.medicines).toEqual(profileNames)
    expect(storedProfile()?.structuredMedicines).toBe(true)

    expect(view.result.current.structuredMode).toBe(true)
    expect(view.result.current.medicines.map(({ name }) => name)).toEqual(['Vitamin D', 'Iron'])
    expect(view.result.current.logs.map(({ clientId }) => clientId).sort())
      .toEqual([takenKey, asNeededKey].sort())
    expect(view.result.current.importPlan.candidates.map(({ name }) => name))
      .toEqual(['Unselected'])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('keeps completed entries after failures and retries only incomplete idempotent entries', async () => {
    const api = fakeServer({
      profile: { structuredMedicines: false, medicines: ['Alpha', 'Beta'] },
      legacy: [legacyRow(
        LEGACY_TAKEN_ID,
        { name: 'beta', time: '07:30', status: 'taken' },
        '2026-03-11T07:31:00.000Z',
      )],
    })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const alphaSetup: MedicineImportConfiguration = { ...SCHEDULED_SETUP, times: ['09:00'] }
    const betaSetup: MedicineImportConfiguration = { ...SCHEDULED_SETUP, times: ['07:30'] }
    const alpha = candidateNamed(view.result, 'Alpha')
    const beta = candidateNamed(view.result, 'Beta')
    const alphaKey = configured(alpha, alphaSetup).clientId
    const betaKey = configured(beta, betaSetup).clientId

    // Alpha saves. Beta is stored, but its response is lost.
    api.postFailures.medicine.push(null, 'after-save')
    let report: MedicineImportExecutionReport | null = null
    await act(async () => {
      report = await view.result.current.importLegacy([
        { candidate: alpha, draft: alphaSetup },
        { candidate: beta, draft: betaSetup, importLegacyLogs: true },
      ])
    })

    expect(report).toEqual({
      created: 1,
      matched: 0,
      skipped: 0,
      notImported: 0,
      convertedLogs: 0,
      incomplete: 1,
    })
    expect(view.result.current.actionError).toBe(MEDICINE_IMPORT_ERRORS.failed)
    expect(view.result.current.retryState).toEqual({ action: 'import' })
    expect(view.result.current.medicines.map(({ name }) => name)).toEqual(['Alpha'])

    // The retry resumes at Beta. Its legacy conversion is then stored, but that response is lost.
    api.postFailures.medicine_log.push('after-save')
    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(false)
    })

    expect(view.result.current.importReport).toEqual({
      created: 2,
      matched: 0,
      skipped: 0,
      notImported: 0,
      convertedLogs: 0,
      incomplete: 1,
    })
    expect(view.result.current.actionError).toBe(MEDICINE_IMPORT_ERRORS.failed)
    expect(view.result.current.medicines.map(({ name }) => name)).toEqual(['Alpha', 'Beta'])

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })

    expect(view.result.current.importReport).toEqual({
      created: 2,
      matched: 0,
      skipped: 0,
      notImported: 0,
      convertedLogs: 1,
      incomplete: 0,
    })
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.retryState).toBeNull()

    const betaId = api.medicines.find((row) => row.clientId === betaKey)?.id ?? ''
    const logKey = scheduledClientId(betaId, YESTERDAY, '07:30')
    // Completed entries never repeat; each retry reuses the failed entry's deterministic key.
    expect(writeCalls(api.calls).map(describeWrite)).toEqual([
      `POST /api/records/medicine ${alphaKey}`,
      'PATCH /api/me/profile',
      `POST /api/records/medicine ${betaKey}`,
      `POST /api/records/medicine ${betaKey}`,
      `POST /api/records/medicine_log ${logKey}`,
      `POST /api/records/medicine_log ${logKey}`,
    ])
    expect(api.medicines.map((row) => row.data.name)).toEqual(['Alpha', 'Beta'])
    expect(api.logs.map((row) => row.clientId)).toEqual([logKey])
    expect(api.calls.filter((call) => call.path === '/api/records/med_log')).toHaveLength(1)
    expect(view.result.current.logs.map(({ clientId }) => clientId)).toEqual([logKey])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('accepts an idempotent response only for the same name, retries one deterministic key, and never updates a collision', async () => {
    const gamma = configured(
      { sourceIndex: 0, name: 'Gamma', normalizedName: 'gamma' },
      SCHEDULED_SETUP,
    )
    const delta = configured(
      { sourceIndex: 1, name: 'Delta', normalizedName: 'delta' },
      AS_NEEDED_SETUP,
    )
    const unrelated = (id: string, clientId: string, name: string) =>
      medicineRow(id, clientId, { name, kind: 'medicine', scheduleMode: 'as_needed', status: 'active' })
    // Synthetic key collisions: rows with other names already hold the import keys.
    const seeded = [
      unrelated(COLLISION_ONE_ID, gamma.clientId, 'Unrelated one'),
      unrelated(COLLISION_TWO_ID, gamma.retryClientId, 'Unrelated two'),
      unrelated(COLLISION_THREE_ID, delta.clientId, 'Unrelated three'),
      medicineRow(EXISTING_ID, 'manual-existing', {
        name: 'existing',
        kind: 'supplement',
        scheduleMode: 'as_needed',
        status: 'archived',
      }),
    ]
    const api = fakeServer({
      profile: { structuredMedicines: true, medicines: ['Gamma', 'Delta', 'Existing'] },
      medicines: seeded,
      legacy: [legacyRow(
        LEGACY_AS_NEEDED_ID,
        { name: 'Existing', time: '10:00', status: 'taken' },
        '2026-03-11T10:01:00.000Z',
      )],
    })
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const existingMatch = view.result.current.importPlan.matched[0]
    expect(existingMatch).toMatchObject({ name: 'Existing', recordId: EXISTING_ID })

    let report: MedicineImportExecutionReport | null = null
    await act(async () => {
      report = await view.result.current.importLegacy([
        { candidate: candidateNamed(view.result, 'Gamma'), draft: SCHEDULED_SETUP },
        { candidate: candidateNamed(view.result, 'Delta'), draft: AS_NEEDED_SETUP },
        // An archived record already represents this name; only its legacy rows convert.
        { candidate: existingMatch, draft: AS_NEEDED_SETUP, importLegacyLogs: true },
      ])
    })

    expect(report).toEqual({
      created: 1,
      matched: 1,
      skipped: 1,
      notImported: 0,
      convertedLogs: 1,
      incomplete: 0,
    })
    expect(delta.retryClientId.startsWith(`${delta.clientId}:`)).toBe(true)
    expect(delta.retryClientId.length).toBeLessThanOrEqual(64)
    expect(writeCalls(api.calls).map(describeWrite)).toEqual([
      `POST /api/records/medicine ${gamma.clientId}`,
      `POST /api/records/medicine ${gamma.retryClientId}`,
      `POST /api/records/medicine ${delta.clientId}`,
      `POST /api/records/medicine ${delta.retryClientId}`,
      `POST /api/records/medicine_log ${asNeededClientId(EXISTING_ID, LEGACY_AS_NEEDED_ID)}`,
    ])

    // Colliding rows are never rewritten, Gamma is not saved, and Delta keeps its retry key.
    expect(api.medicines.slice(0, seeded.length)).toEqual(seeded)
    expect(view.result.current.medicines.map(({ name }) => name)).toEqual([
      'Unrelated one',
      'Unrelated two',
      'Unrelated three',
      'existing',
      'Delta',
    ])
    expect(view.result.current.medicines.at(-1)?.clientId).toBe(delta.retryClientId)
    expect(view.react).not.toHaveBeenCalled()
  })

  it('rejects unconfigured or outdated selections before any request', async () => {
    const api = fakeServer({
      profile: { structuredMedicines: false, medicines: ['Zinc'] },
      legacy: [legacyRow(
        LEGACY_TAKEN_ID,
        { name: 'Zinc', time: '08:00', status: 'taken' },
        '2026-03-11T08:01:00.000Z',
      )],
    })
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const zinc = candidateNamed(view.result, 'Zinc')

    const attempts: Array<[MedicineImportSelection, string | RegExp]> = [
      [{
        candidate: zinc,
        draft: { scheduleMode: 'as_needed', startDate: null, status: 'active' } as unknown as
          MedicineImportConfiguration,
        importLegacyLogs: true,
      }, /^kind /],
      [{
        candidate: zinc,
        draft: { kind: 'medicine', startDate: null, status: 'active' } as unknown as
          MedicineImportConfiguration,
        importLegacyLogs: true,
      }, /^scheduleMode /],
      [{
        candidate: zinc,
        draft: { kind: 'medicine', scheduleMode: 'scheduled', startDate: null, status: 'active' },
        importLegacyLogs: true,
      }, /^times /],
      [{
        candidate: { sourceIndex: 0, name: 'Copper', normalizedName: 'copper' },
        draft: AS_NEEDED_SETUP,
      }, MEDICINE_IMPORT_ERRORS.outdated],
    ]

    for (const [selection, message] of attempts) {
      await act(async () => {
        expect(await view.result.current.importLegacy([selection])).toBeNull()
      })
      expect(view.result.current.actionError).toMatch(message)
      expect(view.result.current.retryState).toBeNull()
    }

    // Nothing was read for conversion and nothing was written.
    expect(api.calls.filter((call) =>
      call.method !== 'GET' || call.path === '/api/records/med_log')).toEqual([])
    expect(view.result.current.importReport).toBeNull()
    expect(view.result.current.importPlan.candidates).toEqual([zinc])
  })
})
