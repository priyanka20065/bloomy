import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addCalendarDays } from '../lib/careTime'
import {
  MEDICINE_IMPORT_ERRORS,
  useMedicines,
  type MedicineImportExecutionReport,
} from '../lib/hooks/useMedicines'
import {
  asNeededClientId,
  CARE_REACTION_LINES,
  configureMedicineImport,
  scheduledClientId,
  type HHMM,
  type ISODate,
  type LegacyMedLog,
  type MedicineImportCandidate,
  type MedicineImportConfiguration,
  type MedicineImportSelection,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

type RecordType = 'medicine' | 'medicine_log'
type StoredRow = RecordView<Record<string, unknown>>
type HookResult = { current: ReturnType<typeof useMedicines> }
/** `after-save` stores the row and then loses the response, as a dropped connection would. */
type PostOutcome = 'after-save' | null
interface ApiCall { method: string; path: string; body: Record<string, unknown> | null }

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
/** User-entered import values that must never reach a Bunny line. */
const PRIVATE = {
  name: 'Quietleaf Private Blend',
  prescribingClinician: 'Dr. Hidden Example',
  reason: 'Private reason text',
  note: 'Private routine note',
} as const
/** Advice and adherence terms that Requirement 17.5 keeps out of reaction lines. */
const ADVICE_TERMS = /recommend|\bdos(?:e|es|age|ing)\b|diagnos|interact|treat|adheren|complian/i

const AS_NEEDED: MedicineImportConfiguration = {
  kind: 'medicine', scheduleMode: 'as_needed', startDate: null, status: 'active',
}
const scheduledAt = (...times: HHMM[]): MedicineImportConfiguration => ({
  kind: 'supplement', scheduleMode: 'scheduled', times, startDate: null, status: 'active',
})
/** A full import report whose unnamed counts are zero. */
const report = (counts: Partial<MedicineImportExecutionReport>): MedicineImportExecutionReport => ({
  created: 0, matched: 0, skipped: 0, notImported: 0, convertedLogs: 0, incomplete: 0, ...counts,
})

const daysAgo = (days: number): ISODate => addCalendarDays(TODAY, -days) as ISODate
const uuid = (suffix: number): string => `123e4567-e89b-12d3-a456-${String(426614178000 + suffix)}`

/** A legacy row `days` before today (negative is future), created no later than the fixed clock. */
const legacyRow = (suffix: number, days: number, data: LegacyMedLog): RecordView<LegacyMedLog> => {
  const createdAt = new Date(NOW.getTime() - Math.max(days, 0) * 86_400_000).toISOString()
  const row = { id: uuid(suffix), type: 'med_log', clientId: null, date: daysAgo(days), data }
  return { ...row, createdAt, updatedAt: createdAt }
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** In-memory Record and Profile API with user-scoped clientId idempotency. */
function fakeServer(profile: Record<string, unknown>, legacy: readonly RecordView<LegacyMedLog>[]) {
  const calls: ApiCall[] = []
  const user = { id: 'user-1', email: 'import@example.com', name: 'Import User', profile }
  const stores: Record<RecordType, StoredRow[]> = { medicine: [], medicine_log: [] }
  /** One entry per upcoming POST of that type; an empty queue lets the POST succeed. */
  const postOutcomes: Record<RecordType, PostOutcome[]> = { medicine: [], medicine_log: [] }
  let legacyReadFailures = 0

  localStorage.setItem('bloomly.token', 'medicine-import-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify(user))

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, path: url.pathname, body })

    if (method === 'GET' && url.pathname === '/api/records/med_log') {
      if (legacyReadFailures === 0) return json(structuredClone(legacy))
      legacyReadFailures -= 1
      return json({ error: 'private server detail' }, 503)
    }
    if (method === 'PATCH' && url.pathname === '/api/me/profile' && body) {
      user.profile = { ...user.profile, ...body }
      return json(structuredClone(user))
    }
    const type = /^\/api\/records\/(medicine|medicine_log)$/.exec(url.pathname)?.[1] as
      RecordType | undefined
    if (type === undefined) return json({ error: 'Unexpected request' }, 404)
    // Both lists start empty and are read only at mount, so no date-range filter is needed.
    if (method === 'GET') return json(structuredClone(stores[type]))
    if (method !== 'POST' || !body) return json({ error: 'Unexpected method' }, 405)

    const outcome = postOutcomes[type].shift() ?? null
    const existing = stores[type].find((row) => row.clientId === body.clientId)
    if (existing) return json(structuredClone(existing))
    const row: StoredRow = {
      id: uuid(500 + calls.length),
      type,
      clientId: String(body.clientId),
      date: typeof body.date === 'string' ? body.date : null,
      data: structuredClone(body.data) as Record<string, unknown>,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    }
    stores[type].push(row)
    if (outcome === 'after-save') return json({ error: 'private server detail' }, 503)
    return json(structuredClone(row))
  }))

  const failNextLegacyRead = (): void => {
    legacyReadFailures += 1
  }
  return { calls, user, stores, postOutcomes, failNextLegacyRead }
}

const savedId = (api: ReturnType<typeof fakeServer>, name: string): string =>
  api.stores.medicine.find((row) => row.data.name === name)?.id ?? ''

/** Every attempted non-GET request in order, with its idempotency key when the body has one. */
const writes = (calls: readonly ApiCall[]): string[] => calls
  .filter((call) => call.method !== 'GET')
  .map((call) => [call.method, call.path, call.body?.clientId].filter(Boolean).join(' '))

function mountHook() {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthProvider>
      <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
    </AuthProvider>
  )
  const view = renderHook(() => useMedicines(), { wrapper })
  return { result: view.result, current: () => view.result.current, react }
}

const waitUntilLoaded = (result: HookResult) =>
  waitFor(() => expect(result.current.loading).toBe(false))

const candidateNamed = (result: HookResult, name: string): MedicineImportCandidate => {
  const candidate = result.current.importPlan.candidates.find((entry) => entry.name === name)
  if (!candidate) throw new Error(`Missing import candidate ${name}`)
  return candidate
}

/** The pure planner owns the deterministic medicine key; the hook must send exactly this one. */
const configuredKey = (candidate: MedicineImportCandidate, setup: MedicineImportConfiguration) => {
  const result = configureMedicineImport(candidate, setup)
  if ('error' in result) throw new Error(result.error)
  return result.data.clientId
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

describe('useMedicines import reports, summaries, and reactions', () => {
  it('summarizes converted facts over 7 and 30 days from elapsed scheduled occurrences only', async () => {
    const profileNames = ['Morning Tonic', 'Relief Drops']
    const api = fakeServer({ structuredMedicines: false, medicines: profileNames }, [
      legacyRow(1, 1, { name: 'Morning Tonic', time: '08:00', status: 'taken' }),
      legacyRow(2, 3, { name: '  morning   TONIC ', time: '20:00', status: 'skipped' }),
      legacyRow(3, 10, { name: 'Morning Tonic', time: '08:00', status: 'taken' }),
      // Converted, but older than the 30-day window.
      legacyRow(4, 40, { name: 'Morning Tonic', time: '08:00', status: 'taken' }),
      // Marked ahead of time: today's 20:00 has not elapsed at noon.
      legacyRow(5, 0, { name: 'Morning Tonic', time: '20:00', status: 'taken' }),
      // An as-needed entry never enters a denominator.
      legacyRow(6, 2, { name: 'Relief Drops', time: '14:00', status: 'taken' }),
      // Not convertible: a future date and an unsupported status.
      legacyRow(7, -1, { name: 'Morning Tonic', time: '08:00', status: 'taken' }),
      legacyRow(8, 5, { name: 'Morning Tonic', time: '08:00', status: 'missed' }),
    ])
    const view = mountHook()
    await waitUntilLoaded(view.result)
    expect(view.current().summaries).toEqual({
      seven: { days: 7, elapsed: 0, taken: 0, skipped: 0, unlogged: 0, percentage: null },
      thirty: { days: 30, elapsed: 0, taken: 0, skipped: 0, unlogged: 0, percentage: null },
    })

    const morning = candidateNamed(view.result, 'Morning Tonic')
    const relief = candidateNamed(view.result, 'Relief Drops')
    const twiceDaily = scheduledAt('08:00', '20:00')
    await act(async () => {
      await view.current().importLegacy([
        { candidate: morning, draft: twiceDaily, importLegacyLogs: true },
        { candidate: relief, draft: AS_NEEDED, importLegacyLogs: true },
      ])
    })
    expect(view.current().importReport)
      .toEqual(report({ created: 2, notImported: 2, convertedLogs: 6 }))

    const morningLog = (days: number, time: HHMM) => `POST /api/records/medicine_log ${
      scheduledClientId(savedId(api, 'Morning Tonic'), daysAgo(days), time)}`
    // Record first, then the flag, then conversions in legacy order. Nothing writes `med_log`.
    expect(writes(api.calls)).toEqual([
      `POST /api/records/medicine ${configuredKey(morning, twiceDaily)}`,
      'PATCH /api/me/profile',
      `POST /api/records/medicine ${configuredKey(relief, AS_NEEDED)}`,
      morningLog(1, '08:00'),
      morningLog(3, '20:00'),
      morningLog(10, '08:00'),
      morningLog(40, '08:00'),
      morningLog(0, '20:00'),
      `POST /api/records/medicine_log ${asNeededClientId(savedId(api, 'Relief Drops'), uuid(6))}`,
    ])
    expect(api.user.profile.medicines).toEqual(profileNames)

    // Every converted fact stays in history, including the as-needed and out-of-window entries.
    expect([...view.current().history.keys()]).toEqual([0, 1, 2, 3, 10, 40].map(daysAgo))
    expect(view.current().today.map(({ time, elapsed, log }) => [time, elapsed, log?.status]))
      .toEqual([['08:00', true, undefined], ['20:00', false, 'taken']])
    // Elapsed: six full days plus today's 08:00 (13), or 29 full days plus today's 08:00 (59).
    expect(view.current().summaries).toEqual({
      seven: { days: 7, elapsed: 13, taken: 1, skipped: 1, unlogged: 11, percentage: 8 },
      thirty: { days: 30, elapsed: 59, taken: 2, skipped: 1, unlogged: 56, percentage: 3 },
    })
    expect(view.react).not.toHaveBeenCalled()
  })

  it('resumes a failed import where it stopped and never repeats a completed entry', async () => {
    const api = fakeServer({ structuredMedicines: true, medicines: ['Evening Calm'] }, [
      legacyRow(11, 1, { name: 'Evening Calm', time: '21:00', status: 'taken' }),
      legacyRow(12, 2, { name: 'evening calm', time: '21:00', status: 'skipped' }),
      legacyRow(13, 3, { name: 'Evening Calm', time: '21:00', status: 'taken' }),
    ])
    const view = mountHook()
    await waitUntilLoaded(view.result)
    const nightly = scheduledAt('21:00')
    const calm = candidateNamed(view.result, 'Evening Calm')
    const selections: MedicineImportSelection[] = [
      { candidate: calm, draft: nightly, importLegacyLogs: true },
    ]

    // Legacy rows are read before the first write, so a failed read leaves nothing behind.
    api.failNextLegacyRead()
    await act(async () => {
      await view.current().importLegacy(selections)
    })
    expect(view.current().importReport).toEqual(report({ incomplete: 1 }))
    expect(view.current().actionError).toBe(MEDICINE_IMPORT_ERRORS.failed)
    expect(writes(api.calls)).toEqual([])

    // Retry: the medicine and one conversion save; the next is stored, but its response is lost.
    api.postOutcomes.medicine_log.push(null, 'after-save')
    await act(async () => {
      expect(await view.current().retryAction()).toBe(false)
    })
    expect(view.current().importReport)
      .toEqual(report({ created: 1, convertedLogs: 1, incomplete: 2 }))
    expect(view.current().retryState).toEqual({ action: 'import' })
    // Only confirmed facts count: 21:00 has elapsed on the six previous days, not yet today.
    expect(view.current().summaries.seven).toEqual({
      days: 7, elapsed: 6, taken: 1, skipped: 0, unlogged: 5, percentage: 17,
    })

    await act(async () => {
      expect(await view.current().retryAction()).toBe(true)
    })
    expect(view.current().importReport).toEqual(report({ created: 1, convertedLogs: 3 }))
    expect(view.current().actionError).toBeNull()
    const summaries = view.current().summaries
    expect(summaries).toEqual({
      seven: { days: 7, elapsed: 6, taken: 2, skipped: 1, unlogged: 3, percentage: 33 },
      thirty: { days: 30, elapsed: 29, taken: 2, skipped: 1, unlogged: 26, percentage: 7 },
    })

    // Repeating the unchanged import matches the saved medicine and every converted fact.
    await act(async () => {
      await view.current().importLegacy(selections)
    })
    expect(view.current().importReport).toEqual(report({ matched: 1, convertedLogs: 3 }))
    expect(view.current().summaries).toEqual(summaries)

    const calmLog = (days: number) =>
      scheduledClientId(savedId(api, 'Evening Calm'), daysAgo(days), '21:00')
    // Completed entries never repeat; only the failed entry is re-sent, with the same key.
    expect(writes(api.calls)).toEqual([
      `POST /api/records/medicine ${configuredKey(calm, nightly)}`,
      ...[1, 2, 2, 3].map((days) => `POST /api/records/medicine_log ${calmLog(days)}`),
    ])
    expect(api.stores.medicine).toHaveLength(1)
    expect(api.stores.medicine_log.map(({ clientId }) => clientId))
      .toEqual([1, 2, 3].map(calmLog))
    // One read per import attempt that had none: the failed read, its retry, and the repeat.
    expect(api.calls.filter(({ path }) => path === '/api/records/med_log')).toHaveLength(3)
    expect(api.user.profile.medicines).toEqual(['Evening Calm'])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('keeps below-three summaries count-only and reacts only with the fixed, identifier-free line', async () => {
    const { name, ...entered } = PRIVATE
    const api = fakeServer({ structuredMedicines: false, medicines: [name] }, [
      legacyRow(21, 3, { name, time: '08:00', status: 'taken' }),
    ])
    const view = mountHook()
    await waitUntilLoaded(view.result)
    await act(async () => {
      await view.current().importLegacy([{
        candidate: candidateNamed(view.result, name),
        draft: { ...scheduledAt('10:00', '08:00'), startDate: TODAY, ...entered },
        importLegacyLogs: true,
      }])
    })
    expect(view.current().importReport).toEqual(report({ created: 1, convertedLogs: 1 }))
    // The hook holds every entered value, so a leak into a Bunny line would be possible.
    expect(view.current().medicines[0]).toMatchObject(PRIVATE)
    // The fact predates the chosen start date: it stays in history but outside every summary.
    expect([...view.current().history.keys()]).toEqual([daysAgo(3)])
    expect(view.current().summaries).toEqual({
      seven: { days: 7, elapsed: 2, taken: 0, skipped: 0, unlogged: 2, percentage: null },
      thirty: { days: 30, elapsed: 2, taken: 0, skipped: 0, unlogged: 2, percentage: null },
    })

    const [eight, ten] = view.current().today
    await act(async () => {
      expect(await view.current().mark(eight, 'taken')).not.toBeNull()
    })
    await act(async () => {
      expect(await view.current().mark(ten, 'skipped')).not.toBeNull()
    })
    expect(view.current().summaries.seven).toEqual({
      days: 7, elapsed: 2, taken: 1, skipped: 1, unlogged: 0, percentage: null,
    })
    expect(api.stores.medicine_log).toHaveLength(3)

    // Import and skip stay silent; the taken mark uses a fixed line with no entered text or id.
    expect(view.react.mock.calls).toEqual([['happy', { line: CARE_REACTION_LINES.taken }]])
    const emitted = JSON.stringify(view.react.mock.calls)
    for (const value of [...Object.values(PRIVATE), eight.medicineId]) {
      expect(emitted).not.toContain(value)
    }
    expect(CARE_REACTION_LINES.taken).not.toMatch(ADVICE_TERMS)
  })
})
