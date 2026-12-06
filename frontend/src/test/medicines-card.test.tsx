import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MEDICINES_CARD_ANNOUNCEMENTS,
  MEDICINES_CARD_TITLE,
  MedicinesCard,
} from '../components/home/MedicinesCard'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  HOME_MEDICINE_MARK_ERROR,
  HOME_MEDICINE_PERSONAL_LOG_NOTICE,
  HOME_MEDICINES_LOAD_ERROR,
} from '../lib/hooks/useHomeMedicines'
import {
  CARE_REACTION_LINES,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
  scheduledClientId,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'
import { setVisibility } from './media'

interface ApiCall {
  method: string
  url: string
  body: Record<string, unknown> | null
}

const BASE_URL = 'https://bloomly.test'
const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const SEEDED_LOG_ID = '123e4567-e89b-12d3-a456-426614174101'
const TODAY_LIST = "Today's routine times"

const createdLogId = (n: number): string =>
  `123e4567-e89b-12d3-a456-${String(426614174200 + n).padStart(12, '0')}`

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const pathOf = (url: string): string => new URL(url, BASE_URL).pathname
const label = (call: ApiCall): string => `${call.method} ${pathOf(call.url)}`
const writes = (calls: readonly ApiCall[]): ApiCall[] => calls.filter((call) => call.method !== 'GET')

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

const logRow = (
  data: Partial<MedicineLogData> = {},
  envelope: Partial<RecordView<MedicineLogData>> = {},
): RecordView<MedicineLogData> => ({
  id: SEEDED_LOG_ID,
  type: 'medicine_log',
  clientId: scheduledClientId(MEDICINE_ID, TODAY, '08:00'),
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

/** In-memory Record API for `medicine` reads and `medicine_log` reads and writes. */
function fakeApi(
  medicines: RecordView<MedicineData>[] = [],
  initialLogs: RecordView<MedicineLogData>[] = [],
) {
  const calls: ApiCall[] = []
  const logs = initialLogs.map((log) => structuredClone(log))
  const controls = { failNextMedicineGet: 0, failNextPost: 0 }
  let created = 0

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, url, body })

    const match = /\/api\/records\/(medicine_log|medicine)(?:\/([^?]+))?(?:\?|$)/.exec(url)
    if (!match) return json({ error: 'Unexpected request' }, 404)
    const [, type, id] = match

    if (method === 'GET') {
      if (type === 'medicine') {
        if (controls.failNextMedicineGet > 0) {
          controls.failNextMedicineGet -= 1
          return json({ error: 'private server detail' }, 503)
        }
        return json(medicines)
      }
      const params = new URL(url, BASE_URL).searchParams
      const from = params.get('from')
      const to = params.get('to')
      return json(logs.filter((log) =>
        (from === null || log.date! >= from) && (to === null || log.date! <= to)))
    }

    if (type !== 'medicine_log') return json({ error: 'Home must not write medicines' }, 500)

    if (method === 'POST') {
      if (controls.failNextPost > 0) {
        controls.failNextPost -= 1
        return json({ error: 'private server detail' }, 503)
      }
      const existing = logs.find((log) => log.clientId === body?.clientId)
      if (existing) return json(existing)
      created += 1
      const row = logRow(body?.data as Partial<MedicineLogData>, {
        id: createdLogId(created),
        clientId: String(body?.clientId),
        date: String(body?.date),
      })
      logs.push(row)
      return json(row)
    }

    const index = logs.findIndex((log) => log.id === id)
    if (index < 0) return json({ error: 'missing' }, 404)
    if (method === 'PUT') {
      logs[index] = {
        ...logs[index],
        date: String(body?.date),
        data: structuredClone(body?.data) as unknown as MedicineLogData,
        updatedAt: new Date(NOW.getTime() + 60_000).toISOString(),
      }
      return json(logs[index])
    }
    if (method === 'DELETE') {
      logs.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    return json({ error: 'Unexpected method' }, 405)
  }))

  return { calls, controls, logs }
}

function renderCard(profile: Record<string, unknown>) {
  localStorage.setItem('bloomly.token', 'medicines-card-test-token')
  localStorage.setItem('bloomly.user', JSON.stringify({
    id: 'user-1',
    email: 'card@example.com',
    name: 'Card User',
    profile: { onboardingCompleted: true, ...profile },
  }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <AuthProvider>
        <BunnyBusProvider bus={bus}>
          <MedicinesCard />
        </BunnyBusProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { card: screen.getByRole('region', { name: MEDICINES_CARD_TITLE }), react, user }
}

const liveRegion = (card: HTMLElement): HTMLElement =>
  card.querySelector<HTMLElement>('[aria-live="polite"]')!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MedicinesCard before structured mode', () => {
  it('lists distinct profile names as read-only reference with the setup link and no writes', async () => {
    const api = fakeApi()
    const { card } = renderCard({
      structuredMedicines: false,
      medicines: ['  Vitamin D ', 'vitamin   d', 'Iron', '   '],
    })

    const names = await within(card).findByRole('list', { name: 'Names saved in your profile' })
    expect(within(names).getAllByRole('listitem').map((item) => item.textContent))
      .toEqual(['Vitamin D', 'Iron'])
    expect(within(card).getByRole('heading', { level: 2, name: MEDICINES_CARD_TITLE }))
      .toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Set up or import medicines' }))
      .toHaveAttribute('href', '/health/medicines')
    expect(within(card).getByText(MEDICINE_SAVE_REMINDER)).toBeInTheDocument()
    expect(within(card).queryByRole('button')).toBeNull()
    expect(api.calls.map(label)).toEqual(['GET /api/records/medicine'])
  })
})

describe('MedicinesCard in structured mode', () => {
  it('keeps an empty structured state instead of restoring profile names', async () => {
    const api = fakeApi()
    const { card } = renderCard({
      structuredMedicines: true,
      medicines: ['Legacy name must not return'],
    })

    expect(await within(card).findByText('No medicines or supplements saved')).toBeInTheDocument()
    expect(within(card).queryByText('Legacy name must not return')).toBeNull()
    expect(within(card).queryByRole('link', { name: 'Set up or import medicines' })).toBeNull()
    expect(within(card).getByRole('link', { name: 'Open medicines' }))
      .toHaveAttribute('href', '/health/medicines')
    expect(within(card).queryByRole('button')).toBeNull()
    expect(writes(api.calls)).toEqual([])
  })

  it('marks a routine time taken with one Happy reaction, then undoes it from the keyboard', async () => {
    const api = fakeApi([medicineRow({ times: ['08:00', '20:00'] })])
    const { card, react, user } = renderCard({ structuredMedicines: true })

    const list = await within(card).findByRole('list', { name: TODAY_LIST })
    const [morning, evening] = within(list).getAllByRole('listitem')
    expect(card).toHaveClass('min-w-0')
    expect(within(morning).getByText('Morning routine')).toHaveClass('break-words')
    expect(within(morning).getByText(/Routine time 08:00/)).toBeInTheDocument()
    expect(within(morning).getByText('Not logged')).toBeInTheDocument()
    expect(within(evening).getByText('Not logged yet')).toBeInTheDocument()
    expect(within(card).getByText('0 of 2 logged')).toBeInTheDocument()
    for (const copy of [HOME_MEDICINE_PERSONAL_LOG_NOTICE, MEDICINE_SAVE_REMINDER, SCHEDULE_STORAGE_NOTICE]) {
      expect(within(card).getByText(copy)).toBeInTheDocument()
    }
    expect(writes(api.calls)).toEqual([])

    const markTaken = within(morning).getByRole('button', {
      name: 'Mark taken for Morning routine at 08:00',
    })
    expect(markTaken).toHaveClass('min-h-11')
    act(() => markTaken.focus())
    await user.keyboard('{Enter}')

    await waitFor(() => expect(within(morning).getByText('Taken')).toBeInTheDocument())
    const undo = within(morning).getByRole('button', {
      name: 'Undo personal log for Morning routine at 08:00',
    })
    await waitFor(() => expect(undo).toHaveFocus())
    expect(within(card).getByText('1 of 2 logged')).toBeInTheDocument()
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.taken)
    expect(react).toHaveBeenCalledTimes(1)
    expect(react).toHaveBeenCalledWith('happy', { line: CARE_REACTION_LINES.taken })
    expect(writes(api.calls).map(label)).toEqual(['POST /api/records/medicine_log'])
    expect(writes(api.calls)[0].body).toMatchObject({
      clientId: scheduledClientId(MEDICINE_ID, TODAY, '08:00'),
      date: TODAY,
      data: { medicineId: MEDICINE_ID, scheduledTime: '08:00', status: 'taken' },
    })

    await user.keyboard('{Enter}')

    await waitFor(() => expect(within(morning).getByText('Not logged')).toBeInTheDocument())
    await waitFor(() => expect(within(morning).getByRole('button', {
      name: 'Mark taken for Morning routine at 08:00',
    })).toHaveFocus())
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.undone)
    expect(react).toHaveBeenCalledTimes(1)
    expect(writes(api.calls).map(label)).toEqual([
      'POST /api/records/medicine_log',
      `DELETE /api/records/medicine_log/${createdLogId(1)}`,
    ])
    expect(api.logs).toEqual([])
  })

  it('keeps the previous state after a failed save and retries from the quiet error', async () => {
    const api = fakeApi([medicineRow()])
    api.controls.failNextPost = 1
    const { card, react, user } = renderCard({ structuredMedicines: true })

    const list = await within(card).findByRole('list', { name: TODAY_LIST })
    const [row] = within(list).getAllByRole('listitem')
    const markSkipped = within(row).getByRole('button', {
      name: 'Mark skipped for Morning routine at 08:00',
    })
    await user.click(markSkipped)

    const dismiss = await within(card).findByRole('button', { name: 'Dismiss' })
    expect(dismiss).toHaveAccessibleDescription(HOME_MEDICINE_MARK_ERROR)
    expect(liveRegion(card)).toHaveTextContent(HOME_MEDICINE_MARK_ERROR)
    expect(within(row).getByText('Not logged')).toBeInTheDocument()
    expect(markSkipped).toHaveFocus()
    expect(api.logs).toEqual([])

    await user.click(within(card).getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(within(row).getByText('Skipped')).toBeInTheDocument())
    expect(within(card).queryByRole('button', { name: 'Dismiss' })).toBeNull()
    expect(liveRegion(card)).toHaveTextContent(MEDICINES_CARD_ANNOUNCEMENTS.skipped)
    await waitFor(() => expect(within(row).getByRole('button', {
      name: 'Undo personal log for Morning routine at 08:00',
    })).toHaveFocus())
    expect(react).not.toHaveBeenCalled()
    expect(writes(api.calls).map(label)).toEqual([
      'POST /api/records/medicine_log',
      'POST /api/records/medicine_log',
    ])
    expect(api.logs).toHaveLength(1)
    expect(api.logs[0].data.status).toBe('skipped')
  })

  it('shows a quiet load error with retry and keeps no stale announcement', async () => {
    const api = fakeApi([medicineRow()])
    api.controls.failNextMedicineGet = 1
    const { card, user } = renderCard({ structuredMedicines: true })

    expect(await within(card).findByText(HOME_MEDICINES_LOAD_ERROR)).toBeInTheDocument()
    expect(within(card).queryByRole('list')).toBeNull()
    expect(liveRegion(card).textContent).toBe('')

    await user.click(within(card).getByRole('button', { name: 'Try again' }))

    const list = await within(card).findByRole('list', { name: TODAY_LIST })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    await waitFor(() => expect(within(card).getByRole('heading', {
      level: 2,
      name: MEDICINES_CARD_TITLE,
    })).toHaveFocus())
    expect(writes(api.calls)).toEqual([])
  })

  it('moves Today to the new Local_Day when the tab becomes visible after midnight', async () => {
    vi.setSystemTime(new Date(2026, 2, 12, 23, 59, 0, 0))
    const api = fakeApi([medicineRow()], [logRow()])
    const { card } = renderCard({ structuredMedicines: true })

    const list = await within(card).findByRole('list', { name: TODAY_LIST })
    expect(within(list).getByText('Taken')).toBeInTheDocument()

    vi.setSystemTime(new Date(2026, 2, 13, 0, 0, 30, 0))
    act(() => setVisibility('visible'))

    await waitFor(() => expect(within(card).getByText('Not logged yet')).toBeInTheDocument())
    expect(within(card).queryByText('Taken')).toBeNull()
    const logReads = api.calls.filter((call) =>
      call.method === 'GET' && pathOf(call.url) === '/api/records/medicine_log')
    expect(new URL(logReads[logReads.length - 1].url, BASE_URL).searchParams.get('from'))
      .toBe('2026-03-13')
    expect(writes(api.calls)).toEqual([])
  })
})
