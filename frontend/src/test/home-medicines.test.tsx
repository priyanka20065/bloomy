/**
 * Home-level medicine source states (task 9.3), rendered through the real `pages/Home.tsx`.
 *
 * `medicines-card.test.tsx` covers the card in isolation and `home-medicines-hook.test.tsx` covers
 * the adapter. These tests check what the whole Home page shows and requests in each effective
 * mode: legacy fallback, stale-flag structured recovery, and the structured empty state after every
 * medicine is removed. Requirements 6.17, 6.18, 6.19, 6.20, 6.22, 13.6.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MEDICINES_CARD_ANNOUNCEMENTS, MEDICINES_CARD_TITLE } from '../components/home/MedicinesCard'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  HOME_MEDICINE_MARK_ERROR,
  HOME_MEDICINE_PERSONAL_LOG_NOTICE,
  HOME_MEDICINE_UNDO_ERROR,
} from '../lib/hooks/useHomeMedicines'
import {
  CARE_REACTION_LINES,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
  scheduledClientId,
  type LegacyMedLog,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'
import { Home } from '../pages/Home'

type Row = RecordView<unknown>

interface ApiCall {
  method: string
  path: string
  query: URLSearchParams
  status: number
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

type WriteMethod = 'POST' | 'PUT' | 'DELETE'

const BASE_URL = 'https://bloomly.test'
const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const LEGACY_LOG_ID = '123e4567-e89b-12d3-a456-426614174901'
const CARD_TITLE = 'Medicines & supplements'
const TODAY_LIST = "Today's routine times"
const PROFILE_LIST = 'Names saved in your profile'
const SETUP_LINK = 'Set up or import medicines'
const SETTLE = { timeout: 3000 }
/** Structured medicine records, the legacy `med_log` type, and the profile API. */
const MEDICINE_SCOPE = /^\/api\/(records\/(medicine|medicine_log|med_log)|me)(\/|$)/
/** Wording the card's generated copy must never use (Requirements 5.14, 13.1, 13.6, 13.7). */
const ADVICE_WORDS =
  /\b(dose|dosage|strength|recommend\w*|diagnos\w*|interaction\w*|treatment|adherence|complian\w*|missed|overdue)\b/i

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const medicineRow = (data: Partial<MedicineData> = {}): RecordView<MedicineData> => ({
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
})

const takenLogRow: RecordView<MedicineLogData> = {
  id: LOG_ID,
  type: 'medicine_log',
  clientId: scheduledClientId(MEDICINE_ID, TODAY, '08:00'),
  date: TODAY,
  data: { medicineId: MEDICINE_ID, scheduledTime: '08:00', status: 'taken', loggedAt: NOW.toISOString() },
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
}

/** A checkmark the removed SupplementsCard used to write for a profile name. */
const legacyLogRow: RecordView<LegacyMedLog> = {
  id: LEGACY_LOG_ID,
  type: 'med_log',
  clientId: null,
  date: TODAY,
  data: { name: 'Vitamin D', time: '08:00', status: 'taken' },
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
}

const createdLogId = (n: number): string =>
  `123e4567-e89b-12d3-a456-${String(426614174200 + n).padStart(12, '0')}`

/**
 * In-memory Record API for the whole Home page. Every record GET is answered from `store`, which is
 * empty for types a test does not seed, so the other Home cards settle quietly. By default Home is
 * read-only, so any write or non-record request is recorded and refused with a 500. With
 * `logWrites`, `medicine_log` POST/PUT/DELETE behave like the Record API: POST is idempotent by
 * clientId, and `failNext` makes the next write of a method fail with a 503.
 */
function fakeHomeApi(seed: Record<string, Row[]> = {}, options: { logWrites?: boolean } = {}) {
  const store = new Map<string, Row[]>(
    Object.entries(seed).map(([type, rows]): [string, Row[]] =>
      [type, rows.map((row) => structuredClone(row))]),
  )
  const calls: ApiCall[] = []
  const failNext: Record<WriteMethod, number> = { POST: 0, PUT: 0, DELETE: 0 }
  let created = 0

  const writeLog = (method: string, id: string | undefined, body: Record<string, unknown> | null) => {
    const logs = store.get('medicine_log') ?? []
    store.set('medicine_log', logs)
    if (method in failNext && failNext[method as WriteMethod] > 0) {
      failNext[method as WriteMethod] -= 1
      return json({ error: 'private server detail' }, 503)
    }
    if (method === 'POST' && id === undefined) {
      const existing = logs.find((row) => row.clientId === body?.clientId)
      if (existing) return json(existing)
      created += 1
      const row: Row = {
        id: createdLogId(created),
        type: 'medicine_log',
        clientId: String(body?.clientId),
        date: String(body?.date),
        data: structuredClone(body?.data),
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }
      logs.push(row)
      return json(row)
    }
    const index = logs.findIndex((row) => row.id === id)
    if (index < 0) return json({ error: 'missing' }, 404)
    if (method === 'PUT') {
      logs[index] = {
        ...logs[index],
        date: String(body?.date),
        data: structuredClone(body?.data),
        updatedAt: new Date(NOW.getTime() + 60_000).toISOString(),
      }
      return json(logs[index])
    }
    if (method === 'DELETE') {
      logs.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    return json({ error: 'Unexpected method' }, 405)
  }

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, BASE_URL)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    const type = /^\/api\/records\/([a-z_]+)$/.exec(url.pathname)?.[1]
    const logPath = /^\/api\/records\/medicine_log(?:\/([^/]+))?$/.exec(url.pathname)
    let response: Response
    if (method === 'GET' && type !== undefined) {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      response = json((store.get(type) ?? []).filter((row) =>
        (from === null || (row.date !== null && row.date >= from))
        && (to === null || (row.date !== null && row.date <= to))))
    } else if (options.logWrites === true && method !== 'GET' && logPath !== null) {
      response = writeLog(method, logPath[1], body)
    } else {
      response = json({ error: 'Home must stay read-only in this test' }, 500)
    }
    calls.push({
      method,
      path: url.pathname,
      query: url.searchParams,
      status: response.status,
      body,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    })
    return response
  }))

  return { calls, store, failNext }
}

const label = (call: ApiCall): string => `${call.method} ${call.path}`

const medicineCalls = (calls: readonly ApiCall[]): string[] =>
  calls.filter((call) => MEDICINE_SCOPE.test(call.path)).map(label)

function renderHome(profile: Record<string, unknown>) {
  localStorage.setItem('bloomly.token', 'home-medicines-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify({
    id: 'user-1',
    email: 'home@example.com',
    name: 'Elena Rose',
    profile: { onboardingCompleted: true, ...profile },
  }))
  // A spied bus records Bunny reactions without starting the real reaction timers.
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const view = render(
    <MemoryRouter>
      <AuthProvider>
        <BunnyBusProvider bus={bus}>
          <ToastProvider>
            <Home />
          </ToastProvider>
        </BunnyBusProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { ...view, react, card: screen.getByRole('region', { name: CARD_TITLE }) }
}

/** Exact card title (6.22) and generated copy without advice, dose, or adherence wording (13.6). */
function expectFactualCard(card: HTMLElement) {
  expect(MEDICINES_CARD_TITLE).toBe(CARD_TITLE)
  expect(within(card).getByRole('heading', { level: 2 }).textContent).toBe(CARD_TITLE)
  expect(card.textContent).not.toMatch(ADVICE_WORDS)
}

/** Every Home request was an answered GET: the other cards loaded quietly and nothing was written. */
function expectReadOnlyHome(calls: readonly ApiCall[]) {
  expect(calls.length).toBeGreaterThan(0)
  expect(calls.filter((call) => call.method !== 'GET' || call.status !== 200).map(label)).toEqual([])
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Home medicines card before structured mode', () => {
  it('lists distinct normalized profile names as read-only reference with the setup link', async () => {
    const api = fakeHomeApi()
    const { card } = renderHome({
      structuredMedicines: false,
      medicines: ['  Vitamin D ', 'vitamin   d', 'VITAMIN D', 'Iron', '   ', ' iron '],
    })

    const names = await within(card).findByRole('list', { name: PROFILE_LIST }, SETTLE)
    expect(within(names).getAllByRole('listitem').map((item) => item.textContent))
      .toEqual(['Vitamin D', 'Iron'])
    expect(within(card).getByText('Saved in your profile')).toBeInTheDocument()
    expect(within(card).getByText(
      'These names are shown for reference only. They have no routine times or personal logs yet.',
    )).toBeInTheDocument()
    expect(within(card).getByText(MEDICINE_SAVE_REMINDER)).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: SETUP_LINK }))
      .toHaveAttribute('href', '/health/medicines')
    // The removed card invented routine times for profile names; the fallback shows none.
    expect(within(card).queryByRole('list', { name: TODAY_LIST })).toBeNull()
    expect(card.textContent).not.toMatch(/\d{1,2}:\d{2}/)
    expectFactualCard(card)

    expect(medicineCalls(api.calls)).toEqual(['GET /api/records/medicine'])
    expect(api.calls.some((call) => call.path === '/api/records/water')).toBe(true)
    expectReadOnlyHome(api.calls)
  })

  it('creates no legacy med_log from the fallback, even with legacy logs stored and names clicked', async () => {
    const api = fakeHomeApi({ med_log: [legacyLogRow] })
    const user = userEvent.setup()
    // An older profile without the structuredMedicines flag.
    const { card } = renderHome({ medicines: ['Vitamin D', 'Iron'] })

    const names = await within(card).findByRole('list', { name: PROFILE_LIST }, SETTLE)
    for (const item of within(names).getAllByRole('listitem')) await user.click(item)

    // The stored legacy checkmark is not read back or shown as a structured state.
    expect(within(card).queryByText(/taken|skipped/i)).toBeNull()
    expect(within(card).queryAllByRole('button')).toEqual([])
    expect(within(card).queryAllByRole('checkbox')).toEqual([])
    expect(within(card).getAllByRole('link').map((link) => link.textContent)).toEqual([SETUP_LINK])
    expectFactualCard(card)

    expect(api.calls.some((call) => call.path.startsWith('/api/records/med_log'))).toBe(false)
    expect(medicineCalls(api.calls)).toEqual(['GET /api/records/medicine'])
    expectReadOnlyHome(api.calls)
  })

  it('offers setup from a profile with no medicine names', async () => {
    const api = fakeHomeApi()
    const { card } = renderHome({})

    expect(await within(card).findByText('No medicines or supplements yet', undefined, SETTLE))
      .toBeInTheDocument()
    expect(within(card).getByText(
      'Add a medicine or supplement to keep its routine times and personal logs here.',
    )).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: SETUP_LINK }))
      .toHaveAttribute('href', '/health/medicines')
    expect(within(card).queryByRole('list')).toBeNull()
    expectFactualCard(card)

    expect(medicineCalls(api.calls)).toEqual(['GET /api/records/medicine'])
    expectReadOnlyHome(api.calls)
  })
})

describe('Home medicines card in structured mode', () => {
  it('recovers structured mode from a saved medicine when the profile flag is stale, without writing', async () => {
    const api = fakeHomeApi({
      medicine: [medicineRow({ times: ['08:00', '20:00'] })],
      medicine_log: [takenLogRow],
    })
    const { card } = renderHome({ structuredMedicines: false, medicines: ['Legacy fallback name'] })

    expect(await within(card).findByText('1 of 2 logged', undefined, SETTLE)).toBeInTheDocument()
    const rows = within(within(card).getByRole('list', { name: TODAY_LIST })).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Morning routine')
    expect(rows[0]).toHaveTextContent('Routine time 08:00')
    expect(within(rows[0]).getByText('Taken')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Not logged yet')).toBeInTheDocument()
    expect(HOME_MEDICINE_PERSONAL_LOG_NOTICE).toBe(
      'Taken and skipped marks are personal logs. They do not confirm that a medicine was medically appropriate.',
    )
    for (const copy of [HOME_MEDICINE_PERSONAL_LOG_NOTICE, MEDICINE_SAVE_REMINDER, SCHEDULE_STORAGE_NOTICE]) {
      expect(within(card).getByText(copy)).toBeInTheDocument()
    }
    expect(within(card).getByRole('link', { name: 'Open medicines' }))
      .toHaveAttribute('href', '/health/medicines')
    // Profile names stop being a routine source anywhere on Home.
    expect(screen.queryByText('Legacy fallback name')).toBeNull()
    expect(within(card).queryByRole('list', { name: PROFILE_LIST })).toBeNull()
    expect(within(card).queryByRole('link', { name: SETUP_LINK })).toBeNull()
    expectFactualCard(card)

    expect(medicineCalls(api.calls)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
    ])
    const logRead = api.calls.find((call) => call.path === '/api/records/medicine_log')
    expect([logRead?.query.get('from'), logRead?.query.get('to')]).toEqual([TODAY, TODAY])
    expectReadOnlyHome(api.calls)
    // Home never repairs the stale flag; only the Medicines page does.
    const stored = JSON.parse(localStorage.getItem('bloomly.user') ?? '{}') as {
      profile?: Record<string, unknown>
    }
    expect(stored.profile?.structuredMedicines).toBe(false)
  })

  it('keeps the structured empty state after every medicine is removed instead of restoring profile names', async () => {
    const api = fakeHomeApi({
      medicine: [medicineRow({ name: 'Vitamin D', kind: 'supplement' })],
      medicine_log: [takenLogRow],
    })
    const profile = { structuredMedicines: true, medicines: ['Vitamin D', 'Magnesium'] }

    const first = renderHome(profile)
    expect(await within(first.card).findByText('1 of 1 logged', undefined, SETTLE)).toBeInTheDocument()
    const list = within(first.card).getByRole('list', { name: TODAY_LIST })
    expect(within(list).getByText('Vitamin D')).toBeInTheDocument()
    expect(within(list).getByText('Taken')).toBeInTheDocument()
    first.unmount()

    // The last medicine was deleted on the Medicines page; the backend cascade removed its logs.
    api.store.set('medicine', [])
    api.store.set('medicine_log', [])
    api.calls.length = 0

    const { card } = renderHome(profile)
    expect(await within(card).findByText('No medicines or supplements saved', undefined, SETTLE))
      .toBeInTheDocument()
    expect(within(card).getByText(
      'Add one on the Medicines page to see its routine times and personal logs here.',
    )).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Open medicines' }))
      .toHaveAttribute('href', '/health/medicines')
    expect(within(card).queryByRole('link', { name: SETUP_LINK })).toBeNull()
    expect(within(card).queryByRole('list')).toBeNull()
    expect(within(card).queryAllByRole('button')).toEqual([])
    expect(screen.queryByText('Vitamin D')).toBeNull()
    expect(screen.queryByText('Magnesium')).toBeNull()
    expectFactualCard(card)

    expect(medicineCalls(api.calls)).toEqual([
      'GET /api/records/medicine',
      'GET /api/records/medicine_log',
    ])
    expectReadOnlyHome(api.calls)
  })
})

/*
 * Home medicine actions (task 9.4). The card calls the same `records` endpoints, Scheduled_Client_Id
 * format, and care headers as the Medicines page. Requirements 4.11, 4.12, 4.16, 6.21, 13.6, 15.10,
 * 15.11, 16.7, 17.1, 17.4.
 */
const FUTURE_MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174002'
const TOMORROW = '2026-03-13'
const MORNING_KEY = scheduledClientId(MEDICINE_ID, TODAY, '08:00')

const writeCalls = (calls: readonly ApiCall[]): ApiCall[] => calls.filter((call) => call.method !== 'GET')

const liveRegion = (card: HTMLElement): HTMLElement =>
  card.querySelector<HTMLElement>('[aria-live="polite"]')!

async function todayRows(card: HTMLElement): Promise<HTMLElement[]> {
  const list = await within(card).findByRole('list', { name: TODAY_LIST }, SETTLE)
  return within(list).getAllByRole('listitem')
}

const action = (row: HTMLElement, name: string, time = '08:00', medicine = 'Morning routine') =>
  within(row).getByRole('button', {
    name: name === 'Undo'
      ? `Undo personal log for ${medicine} at ${time}`
      : `${name} for ${medicine} at ${time}`,
  })

describe('Home medicine actions', () => {
  it('writes nothing until a click, then saves taken once with the exact Scheduled_Client_Id', async () => {
    const api = fakeHomeApi({ medicine: [medicineRow({ times: ['08:00', '20:00'] })] }, { logWrites: true })
    const user = userEvent.setup()
    const { card, react } = renderHome({ structuredMedicines: true })

    const [morning, evening] = await todayRows(card)
    expect(within(morning).getByText('Not logged')).toBeInTheDocument()
    expect(within(evening).getByText('Not logged yet')).toBeInTheDocument()
    expect(within(card).getByText('0 of 2 logged')).toBeInTheDocument()
    expect(liveRegion(card).textContent).toBe('')
    // Mounting Home and showing structured actions performs GET requests only.
    expectReadOnlyHome(api.calls)

    await user.click(action(morning, 'Mark taken'))

    await waitFor(() => expect(within(morning).getByText('Taken')).toBeInTheDocument())
    expect(within(evening).getByText('Not logged yet')).toBeInTheDocument()
    expect(within(card).getByText('1 of 2 logged')).toBeInTheDocument()
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.taken)
    expect(react).toHaveBeenCalledTimes(1)
    expect(react).toHaveBeenCalledWith('happy', { line: CARE_REACTION_LINES.taken })

    const writes = writeCalls(api.calls)
    expect(writes.map(label)).toEqual(['POST /api/records/medicine_log'])
    expect(writes[0].body).toEqual({
      clientId: MORNING_KEY,
      date: TODAY,
      data: { medicineId: MEDICINE_ID, scheduledTime: '08:00', status: 'taken', loggedAt: NOW.toISOString() },
    })
    expect(writes[0].headers['x-bloomly-utc-offset-minutes']).toBe(String(-NOW.getTimezoneOffset()))
    expect(api.store.get('medicine_log')).toHaveLength(1)
    expect(api.calls.some((call) => call.path.startsWith('/api/records/med_log'))).toBe(false)
    expectFactualCard(card)
  })

  it('switches a log to skipped by id, then undoes it back to the unmarked state', async () => {
    const api = fakeHomeApi({ medicine: [medicineRow()], medicine_log: [takenLogRow] }, { logWrites: true })
    const user = userEvent.setup()
    const { card, react } = renderHome({ structuredMedicines: true })

    const [row] = await todayRows(card)
    expect(within(row).getByText('Taken')).toBeInTheDocument()
    expect(writeCalls(api.calls)).toEqual([])

    await user.click(action(row, 'Mark skipped'))
    await waitFor(() => expect(within(row).getByText('Skipped')).toBeInTheDocument())
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.skipped)

    await user.click(action(row, 'Undo'))
    await waitFor(() => expect(within(row).getByText('Not logged')).toBeInTheDocument())
    expect(within(card).getByText('0 of 1 logged')).toBeInTheDocument()
    expect(action(row, 'Mark taken')).toBeInTheDocument()
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.undone)

    const writes = writeCalls(api.calls)
    expect(writes.map(label)).toEqual([
      `PUT /api/records/medicine_log/${LOG_ID}`,
      `DELETE /api/records/medicine_log/${LOG_ID}`,
    ])
    // An edit updates the existing log instead of creating a second one for the occurrence.
    expect(writes[0].body).toEqual({
      date: TODAY,
      data: { medicineId: MEDICINE_ID, scheduledTime: '08:00', status: 'skipped', loggedAt: NOW.toISOString() },
    })
    expect(api.store.get('medicine_log')).toEqual([])
    // Skipped and undo are not taken saves, so they earn no Happy reaction.
    expect(react).not.toHaveBeenCalled()
    expectFactualCard(card)
  })

  it('reconciles an idempotent POST that returns an existing log and applies the latest mark', async () => {
    const api = fakeHomeApi({ medicine: [medicineRow()] }, { logWrites: true })
    const user = userEvent.setup()
    const { card, react } = renderHome({ structuredMedicines: true })

    const [row] = await todayRows(card)
    expect(within(row).getByText('Not logged')).toBeInTheDocument()
    // Another tab saved this occurrence as skipped after Home loaded its logs.
    const earlier = new Date(NOW.getTime() - 3_600_000).toISOString()
    api.store.set('medicine_log', [{
      ...takenLogRow,
      data: { ...takenLogRow.data, status: 'skipped', loggedAt: earlier },
      createdAt: earlier,
      updatedAt: earlier,
    }])

    await user.click(action(row, 'Mark taken'))

    await waitFor(() => expect(within(row).getByText('Taken')).toBeInTheDocument())
    expect(await todayRows(card)).toHaveLength(1)
    expect(within(card).getByText('1 of 1 logged')).toBeInTheDocument()
    expect(writeCalls(api.calls).map(label)).toEqual([
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${LOG_ID}`,
    ])
    expect(writeCalls(api.calls)[0].body?.clientId).toBe(MORNING_KEY)
    const stored = api.store.get('medicine_log') ?? []
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ id: LOG_ID, clientId: MORNING_KEY, data: { status: 'taken' } })
    expect(react).toHaveBeenCalledTimes(1)
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.taken)
  })

  it('restores the previous visible state after failed saves and gives no success reaction', async () => {
    const api = fakeHomeApi({
      medicine: [medicineRow({ times: ['08:00', '20:00'] })],
      medicine_log: [takenLogRow],
    }, { logWrites: true })
    api.failNext.POST = 1
    api.failNext.PUT = 1
    api.failNext.DELETE = 1
    const user = userEvent.setup()
    const { card, react } = renderHome({ structuredMedicines: true })

    const [morning, evening] = await todayRows(card)
    /** Waits for the quiet error, checks it, and dismisses it so the next failure is observable. */
    const expectQuietError = async (row: HTMLElement, message: string) => {
      await waitFor(() => expect(liveRegion(card)).toHaveTextContent(message))
      await waitFor(() => expect(row).not.toHaveAttribute('aria-busy'))
      await user.click(within(card).getByRole('button', { name: 'Dismiss' }))
      await waitFor(() => expect(liveRegion(card).textContent).toBe(''))
    }

    await user.click(action(evening, 'Mark taken', '20:00'))
    await expectQuietError(evening, HOME_MEDICINE_MARK_ERROR)
    expect(within(evening).getByText('Not logged yet')).toBeInTheDocument()

    await user.click(action(morning, 'Mark skipped'))
    await expectQuietError(morning, HOME_MEDICINE_MARK_ERROR)
    expect(within(morning).getByText('Taken')).toBeInTheDocument()

    await user.click(action(morning, 'Undo'))
    await expectQuietError(morning, HOME_MEDICINE_UNDO_ERROR)
    expect(within(morning).getByText('Taken')).toBeInTheDocument()
    expect(within(card).getByText('1 of 2 logged')).toBeInTheDocument()

    expect(writeCalls(api.calls).map(label)).toEqual([
      'POST /api/records/medicine_log',
      `PUT /api/records/medicine_log/${LOG_ID}`,
      `DELETE /api/records/medicine_log/${LOG_ID}`,
    ])
    expect(writeCalls(api.calls).every((call) => call.status === 503)).toBe(true)
    expect(api.store.get('medicine_log')).toEqual([takenLogRow])
    expect(react).not.toHaveBeenCalled()
    expectFactualCard(card)
  })

  it('shows no row or action for a schedule that starts on a future day', async () => {
    const api = fakeHomeApi({
      medicine: [
        medicineRow({ times: ['20:00'] }),
        {
          ...medicineRow({ name: 'Starts tomorrow', times: ['09:00'] }),
          id: FUTURE_MEDICINE_ID,
          clientId: `medicine-${FUTURE_MEDICINE_ID}`,
          date: TOMORROW,
        },
      ],
    }, { logWrites: true })
    const user = userEvent.setup()
    const { card } = renderHome({ structuredMedicines: true })

    const rows = await todayRows(card)
    expect(rows).toHaveLength(1)
    expect(within(card).queryByText('Starts tomorrow')).toBeNull()
    expect(within(card).queryAllByRole('button', { name: /Starts tomorrow/ })).toEqual([])
    expect(within(card).getByText('0 of 1 logged')).toBeInTheDocument()

    // A later routine time today is still today's occurrence and can be logged.
    await user.click(action(rows[0], 'Mark taken', '20:00'))
    await waitFor(() => expect(within(rows[0]).getByText('Taken')).toBeInTheDocument())
    const writes = writeCalls(api.calls)
    expect(writes.map(label)).toEqual(['POST /api/records/medicine_log'])
    expect(writes[0].body).toMatchObject({
      clientId: scheduledClientId(MEDICINE_ID, TODAY, '20:00'),
      date: TODAY,
      data: { medicineId: MEDICINE_ID, scheduledTime: '20:00' },
    })
    expect(JSON.stringify(writes)).not.toContain(FUTURE_MEDICINE_ID)
    expect(JSON.stringify(writes)).not.toContain(TOMORROW)
  })

  it('accepts one action at a time and keeps announcements and reaction lines identifier-free', async () => {
    const api = fakeHomeApi({ medicine: [medicineRow()] }, { logWrites: true })
    const { card, react } = renderHome({ structuredMedicines: true })

    const [row] = await todayRows(card)
    // Two synchronous clicks: the second lands while the first save is still pending.
    fireEvent.click(action(row, 'Mark taken'))
    fireEvent.click(action(row, 'Mark skipped'))

    await waitFor(() => expect(within(row).getByText('Taken')).toBeInTheDocument())
    expect(writeCalls(api.calls).map(label)).toEqual(['POST /api/records/medicine_log'])
    expect(api.store.get('medicine_log')).toHaveLength(1)
    expect(react).toHaveBeenCalledTimes(1)

    const spoken = [...Object.values(MEDICINES_CARD_ANNOUNCEMENTS), CARE_REACTION_LINES.taken]
    for (const line of spoken) {
      expect(line).not.toContain('Morning routine')
      expect(line).not.toMatch(ADVICE_WORDS)
    }
    expect(liveRegion(card)).toHaveAttribute('role', 'status')
    expect(liveRegion(card)).toHaveAttribute('aria-atomic', 'true')
    expect(liveRegion(card).textContent).not.toContain('Morning routine')
  })
})
