/**
 * Medicines page logging, history, and summaries (task 7.11), rendered through `pages/Medicines.tsx`
 * against an in-memory Record API. States are read from text and roles, never from colors or
 * classes. Summary numbers are compared with the pure `adherenceSummary` projection.
 * Requirements 4.4, 4.5, 4.15-4.18, 5.2, 5.4-5.13, 15.15, 16.7.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatHistoryDay } from '../components/medicines/MedicineHistory'
import { formatOccurrenceDay, OCCURRENCE_ROW_MESSAGES } from '../components/medicines/OccurrenceRow'
import { AS_NEEDED_MESSAGES } from '../components/medicines/MedicineScheduleSections'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { MEDICINE_LOG_ACTION_ERRORS } from '../lib/hooks/useMedicines'
import {
  adherenceSummary,
  scheduledClientId,
  type HHMM,
  type ISODate,
  type Medicine,
  type MedicineData,
  type MedicineLog,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'
import { Medicines } from '../pages/Medicines'

type Row = RecordView<unknown>
type WriteMethod = 'POST' | 'PUT' | 'DELETE'

interface ApiCall {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | null
}

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const MED_A = '123e4567-e89b-12d3-a456-426614174001'
const MED_B = '123e4567-e89b-12d3-a456-426614174002'
const MED_PRN = '123e4567-e89b-12d3-a456-426614174003'
const SETTLE = { timeout: 3000 }

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Local wall-clock instant on a Local_Day, as an ISO string. */
const at = (date: string, hour: number): string => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, hour, 30).toISOString()
}

const medicineRow = (id: string, data: Partial<MedicineData>, date: string | null = null): Row => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date,
  data: { name: 'Morning routine', kind: 'medicine', scheduleMode: 'scheduled', times: ['08:00'], status: 'active', ...data },
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
})

const logRow = (n: number, medicineId: string, date: string, status: 'taken' | 'skipped', time = '08:00'): Row => ({
  id: `123e4567-e89b-12d3-a456-${String(426614174100 + n)}`,
  type: 'medicine_log',
  clientId: scheduledClientId(medicineId, date as ISODate, time as HHMM),
  date,
  data: { medicineId, scheduledTime: time, status, loggedAt: at(date, 8) },
  createdAt: at(date, 8),
  updatedAt: at(date, 8),
})

const asMedicine = (row: Row): Medicine => ({
  ...(row.data as MedicineData),
  id: row.id, date: row.date as ISODate | null, clientId: row.clientId, createdAt: row.createdAt, updatedAt: row.updatedAt,
})
const asLog = (row: Row): MedicineLog => ({
  ...(row.data as MedicineLogData),
  id: row.id, date: row.date as ISODate, clientId: String(row.clientId), createdAt: row.createdAt, updatedAt: row.updatedAt,
})

/**
 * In-memory Record API (copied from home-medicines.test.tsx with log writes on). GETs honor
 * from/to; medicine_log POST is idempotent by clientId; `failNext` fails the next write of a method.
 */
function fakeApi(seed: Record<string, Row[]> = {}) {
  const store = new Map<string, Row[]>(Object.entries(seed).map(([type, rows]): [string, Row[]] =>
    [type, rows.map((row) => structuredClone(row))]))
  const calls: ApiCall[] = []
  const failNext: Record<WriteMethod, number> = { POST: 0, PUT: 0, DELETE: 0 }
  let created = 0

  const writeLog = (method: string, id: string | undefined, body: Record<string, unknown> | null): Response => {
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
        id: `123e4567-e89b-12d3-a456-${String(426614174200 + created)}`,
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
      logs[index] = { ...logs[index], date: String(body?.date), data: structuredClone(body?.data), updatedAt: new Date(NOW.getTime() + 60_000).toISOString() }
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
    const url = new URL(raw, 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    calls.push({ method, path: url.pathname, query: url.searchParams, body })
    const type = /^\/api\/records\/([a-z_]+)$/.exec(url.pathname)?.[1]
    const logPath = /^\/api\/records\/medicine_log(?:\/([^/]+))?$/.exec(url.pathname)
    if (url.pathname === '/api/me/profile' && method === 'PATCH') return json({ ...body })
    if (method === 'GET' && type !== undefined) {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      return json((store.get(type) ?? []).filter((row) =>
        (from === null || (row.date !== null && row.date >= from))
        && (to === null || (row.date !== null && row.date <= to))))
    }
    if (method !== 'GET' && logPath !== null) return writeLog(method, logPath[1], body)
    return json({ error: 'Unexpected request' }, 404)
  }))

  const writes = () => calls.filter((call) => call.method !== 'GET' && call.path.startsWith('/api/records/'))
  return { calls, store, failNext, writes }
}

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'medicines-ui-logging-token')
  localStorage.setItem(USER_KEY, JSON.stringify({
    id: 'user-1', email: 'medicines@example.com', name: 'Medicine User',
    profile: { onboardingCompleted: true, structuredMedicines: true },
  }))
  const bus = createReactionBus()
  vi.spyOn(bus, 'react').mockReturnValue(1)
  return render(
    <MemoryRouter initialEntries={['/health/medicines']}>
      <AuthProvider>
        <BunnyBusProvider bus={bus}>
          <Medicines />
        </BunnyBusProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const region = (name: string) => screen.getByRole('region', { name })
const todayRow = async (name: string) =>
  within(await screen.findByRole('region', { name: 'Today' }, SETTLE)).getByRole('listitem', { name })

/** The state is spelled out in text, with an assistive prefix, so it never depends on color. */
function expectState(row: HTMLElement, label: 'Taken' | 'Skipped' | 'Not logged' | 'Not logged yet') {
  expect(within(row).getByText(label, { exact: true })).toBeInTheDocument()
  expect(row).toHaveTextContent(`Personal log status: ${label}`)
}

function shownSummary(days: 7 | 30) {
  const card = region(`Last ${days} days`)
  const value = (label: string) =>
    Number(within(card).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent)
  return { card, taken: value('Taken'), skipped: value('Skipped'), unlogged: value('Not logged') }
}

/** Paragraphs in a summary card that state a percentage, matched on their full text. */
const percentageLines = (card: HTMLElement): string[] =>
  [...card.querySelectorAll('p')].map((p) => p.textContent ?? '').filter((text) => text.includes('%'))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Medicines page logging', () => {
  it('marks a Today row taken with its exact scheduled client id and shows Taken in Today and Upcoming', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ medicine: [medicineRow(MED_A, {})] })
    renderPage()

    const row = await todayRow('Morning routine')
    expectState(row, 'Not logged')
    await user.click(within(row).getByRole('button', { name: /^Mark taken/ }))

    await waitFor(() => expectState(row, 'Taken'))
    expect(within(row).getByRole('status')).toHaveTextContent(OCCURRENCE_ROW_MESSAGES.taken)
    expect(within(row).queryByRole('button', { name: /^Mark taken/ })).not.toBeInTheDocument()
    expect(within(row).getByRole('button', { name: /^Edit log/ })).toBeEnabled()
    const [post] = api.writes()
    expect(api.writes()).toHaveLength(1)
    expect(post.method).toBe('POST')
    expect(post.body).toEqual({
      clientId: scheduledClientId(MED_A, TODAY, '08:00'),
      date: TODAY,
      data: { medicineId: MED_A, scheduledTime: '08:00', status: 'taken', loggedAt: NOW.toISOString() },
    })
    const upcomingToday = within(region('Upcoming')).getByRole('region', { name: `Today, ${formatOccurrenceDay(TODAY)}` })
    expectState(within(upcomingToday).getByRole('listitem', { name: 'Morning routine' }), 'Taken')
  })

  it('marks skipped, edits the log to taken with a note, then undoes it back to Not logged', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ medicine: [medicineRow(MED_A, {})] })
    renderPage()

    const row = await todayRow('Morning routine')
    await user.click(within(row).getByRole('button', { name: /^Mark skipped/ }))
    await waitFor(() => expectState(row, 'Skipped'))

    await user.click(within(row).getByRole('button', { name: /^Edit log/ }))
    const dialog = screen.getByRole('dialog', { name: 'Edit personal log' })
    expect(within(dialog).getByRole('radio', { name: 'Skipped' })).toBeChecked()
    await user.click(within(dialog).getByRole('radio', { name: 'Taken' }))
    await user.type(within(dialog).getByRole('textbox', { name: 'Note (optional)' }), 'After breakfast')
    await user.click(within(dialog).getByRole('button', { name: 'Save log' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit personal log' })).not.toBeInTheDocument())
    expectState(row, 'Taken')
    const savedId = api.store.get('medicine_log')?.[0].id
    const put = api.writes().find((call) => call.method === 'PUT')
    expect(put?.path).toBe(`/api/records/medicine_log/${savedId}`)
    expect(put?.body?.data).toMatchObject({ medicineId: MED_A, scheduledTime: '08:00', status: 'taken', note: 'After breakfast' })

    await user.click(within(row).getByRole('button', { name: /^Undo/ }))
    await waitFor(() => expectState(row, 'Not logged'))
    expect(within(row).getByRole('status')).toHaveTextContent(OCCURRENCE_ROW_MESSAGES.undone)
    expect(within(row).getByRole('button', { name: /^Mark taken/ })).toBeEnabled()
    expect(api.writes().map((call) => call.method)).toEqual(['POST', 'PUT', 'DELETE'])
    expect(api.store.get('medicine_log')).toEqual([])
  })

  it('logs an as-needed entry with a unique client id, keeps it read-only in History, and out of the summary', async () => {
    const user = userEvent.setup()
    const medicines = [medicineRow(MED_A, {}), medicineRow(MED_PRN, { name: 'Evening tea', kind: 'supplement', scheduleMode: 'as_needed', times: undefined })]
    const api = fakeApi({ medicine: medicines })
    renderPage()

    const section = await screen.findByRole('region', { name: 'As-needed medicines' }, SETTLE)
    const before = shownSummary(7)
    await user.click(within(section).getByRole('button', { name: 'Log taken now for Evening tea' }))

    await waitFor(() => expect(within(section).getByRole('status')).toHaveTextContent(AS_NEEDED_MESSAGES.saved))
    expect(within(section).getByText('Last entry saved at 12:00.')).toBeInTheDocument()
    const [post] = api.writes()
    expect(post.body?.clientId).toMatch(new RegExp(`^medicine-log:${MED_PRN}:as-needed:[0-9a-f-]{36}$`))
    expect(post.body?.date).toBe(TODAY)
    expect(post.body?.data).toEqual({ medicineId: MED_PRN, status: 'taken', loggedAt: NOW.toISOString() })

    const history = region('History')
    const entry = within(history).getByText('Evening tea').closest('li') as HTMLElement
    expect(entry).toHaveTextContent('As-needed entry')
    expect(entry).toHaveTextContent('Personal log status: Taken')
    expect(within(entry).getByText('As-needed entries are shown as saved and cannot be changed here.')).toBeInTheDocument()
    expect(within(entry).queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument()
    const after = shownSummary(7)
    expect({ ...after, card: null }).toEqual({ ...before, card: null })
  })

  it('keeps future Upcoming rows disabled with a text reason and never writes for them', async () => {
    const api = fakeApi({ medicine: [medicineRow(MED_A, {})] })
    renderPage()

    const upcoming = await screen.findByRole('region', { name: 'Upcoming' }, SETTLE)
    const markButtons = within(upcoming).getAllByRole('button', { name: /^Mark taken/ })
    expect(markButtons).toHaveLength(7)
    expect(markButtons.filter((button) => button.hasAttribute('disabled'))).toHaveLength(6)

    const tomorrow = within(upcoming).getByRole('region', { name: formatOccurrenceDay('2026-03-13') })
    const row = within(tomorrow).getByRole('listitem', { name: 'Morning routine' })
    expectState(row, 'Not logged yet')
    for (const name of [/^Mark taken/, /^Mark skipped/]) {
      const button = within(row).getByRole('button', { name })
      expect(button).toBeDisabled()
      expect(button).toHaveAccessibleDescription(OCCURRENCE_ROW_MESSAGES.future)
      fireEvent.click(button)
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(api.writes()).toEqual([])
    expectState(row, 'Not logged yet')
  })

  it('labels an elapsed unlogged routine time Not logged and a later one Not logged yet', async () => {
    fakeApi({ medicine: [medicineRow(MED_A, {}), medicineRow(MED_B, { name: 'Evening routine', times: ['20:00'] })] })
    renderPage()

    expectState(await todayRow('Morning routine'), 'Not logged')
    const evening = await todayRow('Evening routine')
    expectState(evening, 'Not logged yet')
    expect(within(evening).getByRole('button', { name: /^Mark taken/ })).toBeEnabled()
  })

  it('loads an older History range on request and shows its logs without dropping loaded ones', async () => {
    const user = userEvent.setup()
    const api = fakeApi({
      medicine: [medicineRow(MED_A, {})],
      medicine_log: [logRow(1, MED_A, '2026-03-11', 'taken'), logRow(2, MED_A, '2026-02-01', 'skipped')],
    })
    renderPage()

    const history = await screen.findByRole('region', { name: 'History' }, SETTLE)
    await within(history).findByRole('heading', { name: formatHistoryDay('2026-03-11') }, SETTLE)
    expect(within(history).queryByRole('heading', { name: formatHistoryDay('2026-02-01') })).not.toBeInTheDocument()
    expect(history).toHaveTextContent(`Showing personal logs from ${formatHistoryDay('2026-02-11')} to today.`)

    await user.click(within(history).getByRole('button', { name: 'Load older logs' }))

    const older = await within(history).findByRole('region', { name: formatHistoryDay('2026-02-01') }, SETTLE)
    expect(older).toHaveTextContent('Personal log status: Skipped')
    expect(within(history).getByRole('heading', { name: formatHistoryDay('2026-03-11') })).toBeInTheDocument()
    await waitFor(() => expect(history).toHaveTextContent(`Showing personal logs from ${formatHistoryDay('2026-01-12')} to today.`))
    const ranged = api.calls.filter((call) => call.method === 'GET' && call.path === '/api/records/medicine_log')
    expect(ranged.at(-1)?.query.get('from')).toBe('2026-01-12')
    expect(ranged.at(-1)?.query.get('to')).toBe('2026-02-10')
  })
})

describe('Medicines page logging summaries', () => {
  it('shows 7-day and 30-day counts and percentages equal to the pure projection', async () => {
    const medicines = [medicineRow(MED_A, {}, '2026-02-25')]
    const logs = [
      logRow(1, MED_A, '2026-03-12', 'taken'), logRow(2, MED_A, '2026-03-11', 'taken'),
      logRow(3, MED_A, '2026-03-10', 'skipped'), logRow(4, MED_A, '2026-03-01', 'taken'),
      logRow(5, MED_A, '2026-02-26', 'taken'),
    ]
    fakeApi({ medicine: medicines, medicine_log: logs })
    renderPage()
    await screen.findByRole('region', { name: 'Today' }, SETTLE)

    for (const days of [7, 30] as const) {
      const expected = adherenceSummary(medicines.map(asMedicine), logs.map(asLog), NOW, days)
      await waitFor(() => expect(shownSummary(days).taken).toBe(expected.taken))
      const shown = shownSummary(days)
      expect({ taken: shown.taken, skipped: shown.skipped, unlogged: shown.unlogged })
        .toEqual({ taken: expected.taken, skipped: expected.skipped, unlogged: expected.unlogged })
      expect(shown.card).toHaveTextContent(`${expected.elapsed} routine times passed`)
      expect(expected.percentage).not.toBeNull()
      expect(percentageLines(shown.card)).toEqual([
        `${expected.percentage}% of ${expected.elapsed} routine times marked Taken`,
      ])
    }
    // Guards the scenario itself: the two periods really differ.
    expect(shownSummary(30).unlogged).toBeGreaterThan(shownSummary(7).unlogged)
  })

  it.each([
    { start: '2026-03-11', elapsed: 2, showsPercentage: false },
    { start: '2026-03-10', elapsed: 3, showsPercentage: true },
  ])('shows a percentage only when at least 3 routine times passed (start $start)', async ({ start, elapsed, showsPercentage }) => {
    const medicines = [medicineRow(MED_A, {}, start)]
    const logs = [logRow(1, MED_A, '2026-03-11', 'taken')]
    fakeApi({ medicine: medicines, medicine_log: logs })
    renderPage()
    await screen.findByRole('region', { name: 'Today' }, SETTLE)

    for (const days of [7, 30] as const) {
      const expected = adherenceSummary(medicines.map(asMedicine), logs.map(asLog), NOW, days)
      expect(expected.elapsed).toBe(elapsed)
      await waitFor(() => expect(shownSummary(days).taken).toBe(1))
      const { card } = shownSummary(days)
      expect(card).toHaveTextContent(`${elapsed} routine times passed`)
      if (showsPercentage) {
        expect(percentageLines(card)).toEqual([`${expected.percentage}% of ${elapsed} routine times marked Taken`])
      } else {
        expect(expected.percentage).toBeNull()
        expect(percentageLines(card)).toEqual([])
        expect(within(card).getByText('A percentage appears once at least 3 routine times have passed in this period.')).toBeInTheDocument()
      }
    }
  })
})

describe('Medicines page failed logging', () => {
  it('keeps the previous state with a message after failed mark and edit saves, then retries with the same client id', async () => {
    const user = userEvent.setup()
    const api = fakeApi({
      medicine: [medicineRow(MED_A, {}), medicineRow(MED_B, { name: 'Iron routine', times: ['09:00'] })],
      medicine_log: [logRow(1, MED_A, TODAY, 'taken')],
    })
    renderPage()

    // A failed edit keeps the saved Taken log.
    const taken = await todayRow('Morning routine')
    await waitFor(() => expectState(taken, 'Taken'))
    api.failNext.PUT = 1
    await user.click(within(taken).getByRole('button', { name: /^Edit log/ }))
    const dialog = screen.getByRole('dialog', { name: 'Edit personal log' })
    await user.click(within(dialog).getByRole('radio', { name: 'Skipped' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save log' }))
    expect((await within(dialog).findAllByText(MEDICINE_LOG_ACTION_ERRORS.editLog)).length).toBeGreaterThan(0)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expectState(taken, 'Taken')
    expect((api.store.get('medicine_log')?.[0].data as MedicineLogData).status).toBe('taken')

    // A failed mark keeps Not logged, then Try again saves through the same occurrence key.
    const iron = await todayRow('Iron routine')
    api.failNext.POST = 1
    await user.click(within(iron).getByRole('button', { name: /^Mark taken/ }))
    expect((await within(iron).findAllByText(MEDICINE_LOG_ACTION_ERRORS.mark)).length).toBeGreaterThan(0)
    expectState(iron, 'Not logged')
    expect(within(iron).getByRole('button', { name: /^Mark taken/ })).toBeInTheDocument()

    await user.click(within(iron).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expectState(iron, 'Taken'))
    expect(within(iron).queryByText(MEDICINE_LOG_ACTION_ERRORS.mark)).not.toBeInTheDocument()
    const posts = api.writes().filter((call) => call.method === 'POST')
    expect(posts.map((call) => call.body?.clientId)).toEqual([
      scheduledClientId(MED_B, TODAY, '09:00'),
      scheduledClientId(MED_B, TODAY, '09:00'),
    ])
  })
})
