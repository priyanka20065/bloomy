import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { MindfulChecklist } from '../components/home/HomeSections'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { sumWater } from '../lib/hooks/useWater'
import { scheduledClientId } from '../lib/medicines'
import { Home } from '../pages/Home'

const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'
const LOG_ID = '123e4567-e89b-12d3-a456-426614174101'

interface Call {
  method: string
  url: string
  body: { data?: unknown } | null
}

/** Tiny in-memory fake of /api/records: GET lists `seed[type]`, POST echoes with an id, PUT echoes. */
function mockApi(seed: Record<string, unknown[]> = {}) {
  const calls: Call[] = []
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
    const type = m?.[1] ?? ''
    if (method === 'GET') return new Response(JSON.stringify(seed[type] ?? []), { status: 200 })
    if (type === 'medicine_log') {
      // Structured logs need a UUID and real timestamps for the Home card to accept the echo.
      const at = new Date().toISOString()
      return new Response(JSON.stringify({ id: m?.[2] ?? LOG_ID, type, clientId: body.clientId ?? null, date: body.date, data: body.data, createdAt: at, updatedAt: at }), { status: 200 })
    }
    const id = m?.[2] ?? `${type}-1`
    return new Response(JSON.stringify({ id, type, clientId: body.clientId ?? null, date: body.date, data: body.data, createdAt: '', updatedAt: '' }), { status: 200 })
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

function signIn(name = 'Elena Rose', profile: Record<string, unknown> | null = null) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name, profile }))
}

const wrap = (ui: ReactNode) =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>{ui}</ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )

afterEach(() => vi.unstubAllGlobals())

describe('water', () => {
  it('sums record amounts', () => {
    const r = (ml: unknown) => ({ id: 'x', type: 'water', clientId: null, date: null, data: { ml }, createdAt: '', updatedAt: '' })
    expect(sumWater([r(250), r(500), r('bad')] as never)).toBe(750)
  })

  it('shows the backend total and +250ml creates a water record', async () => {
    signIn()
    const water = [
      { id: 'a', data: { ml: 500 } },
      { id: 'b', data: { ml: 250 } },
    ]
    const calls = mockApi({ water })
    wrap(<Home />)
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('750'))
    await userEvent.click(screen.getByRole('button', { name: '250ml' }))
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('1,000'))
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/records/water'))
    expect(post?.body?.data).toEqual({ ml: 250 })
  })

  it('rolls back when saving fails', async () => {
    signIn()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Response(JSON.stringify({ error: 'nope' }), { status: 500 }) : new Response('[]', { status: 200 }),
      ),
    )
    wrap(<Home />)
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('0'))
    await userEvent.click(screen.getByRole('button', { name: '250ml' }))
    await waitFor(() => expect(screen.getByText('nope')).toBeInTheDocument())
    expect(screen.getByTestId('water-total')).toHaveTextContent('0')
  })
})

describe('mindful checklist', () => {
  it('creates the day record on the first tick and updates it on the next', async () => {
    signIn()
    const calls = mockApi()
    wrap(<MindfulChecklist />)
    await waitFor(() => expect(calls.some((c) => c.method === 'GET')).toBe(true))
    await userEvent.click(screen.getByLabelText(/Morning walk/))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1))
    await userEvent.click(screen.getByLabelText(/gratitude/))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1))
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toContain('/api/records/checklist/')
    expect(put.body?.data).toEqual({ items: { walk: true, gratitude: true } })
    expect(calls.map((c) => c.method).filter((m) => m !== 'GET')).toEqual(['POST', 'PUT'])
  })
})

describe('Home', () => {
  it("greets the user by first name and survives a down backend", async () => {
    signIn('Elena Rose')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    wrap(<Home />)
    expect(screen.getByText(/Good (morning|afternoon|evening), Elena! 🌷/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
  })

  it('shows the living bunny in the hero and puts the reaction line in the hero bubble (1.6, 6.10, 12.4)', async () => {
    signIn('Elena Rose')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const bus = createReactionBus()
    wrap(
      <BunnyBusProvider bus={bus}>
        <Home />
      </BunnyBusProvider>,
    )
    expect(screen.getByRole('button', { name: 'Bloom the bunny, feeling happy' })).toBeInTheDocument()
    expect(screen.queryByTestId('bunny-bubble')).not.toBeInTheDocument()
    act(() => {
      bus.react('excited', { durationMs: 1500, line: 'Boing! Hello there!' })
    })
    expect(screen.getByText(/Bloom says: Boing! Hello there!/)).toBeInTheDocument()
    expect(screen.queryByTestId('bunny-bubble')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    act(() => bus.reset())
  })
})

/*
 * Network ordering after the SupplementsCard was replaced by MedicinesCard (task 9.5). Home may add
 * the documented medicine GETs, but mounting writes nothing: no profile PATCH, no medicine or
 * medicine_log write, and no legacy `med_log` request. Explicit checklist writes keep their order,
 * and one explicit medicine action adds exactly one structured write. Requirements 6.20, 6.21,
 * 18.1, 18.17.
 */
describe('Home network ordering with the medicines card', () => {
  const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
  const TODAY = '2026-03-12'
  const medicineRow = {
    id: MEDICINE_ID,
    type: 'medicine',
    clientId: `medicine-${MEDICINE_ID}`,
    date: null,
    data: { name: 'Morning routine', kind: 'medicine', scheduleMode: 'scheduled', times: ['08:00'], status: 'active' },
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  }

  const path = (c: Call) => new URL(c.url, 'http://bloomly.test').pathname
  const label = (c: Call) => `${c.method} ${path(c)}`
  const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET').map(label)
  const medicineReads = (calls: Call[]) =>
    calls.filter((c) => /^\/api\/records\/(medicine|medicine_log|med_log)(\/|$)/.test(path(c))).map(label)
  const card = () => screen.getByRole('region', { name: 'Medicines & supplements' })

  /** Mount-time guarantees shared by both medicine modes. */
  function expectQuietMount(calls: Call[]) {
    expect(calls.length).toBeGreaterThan(0)
    expect(writes(calls)).toEqual([])
    expect(calls.some((c) => path(c).startsWith('/api/me') && c.method !== 'GET')).toBe(false)
    expect(calls.some((c) => path(c).startsWith('/api/records/med_log'))).toBe(false)
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  afterEach(() => vi.useRealTimers())

  it('mounts read-only in the legacy fallback and keeps water and checklist writes in their previous order', async () => {
    signIn('Elena Rose', { onboardingCompleted: true, structuredMedicines: false, medicines: ['Vitamin D'] })
    const calls = mockApi()
    wrap(<Home />)

    await waitFor(() => expect(within(card()).getByText('Vitamin D')).toBeInTheDocument())
    await waitFor(() => expect(calls.some((c) => path(c) === '/api/records/checklist')).toBe(true))
    expectQuietMount(calls)
    expect(medicineReads(calls)).toEqual(['GET /api/records/medicine'])

    await userEvent.click(screen.getByRole('button', { name: '250ml' }))
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('250'))
    await userEvent.click(screen.getByLabelText(/Morning walk/))
    await waitFor(() => expect(writes(calls)).toHaveLength(2))
    await userEvent.click(screen.getByLabelText(/gratitude/))
    await waitFor(() => expect(writes(calls)).toHaveLength(3))

    expect(writes(calls)).toEqual([
      'POST /api/records/water',
      'POST /api/records/checklist',
      'PUT /api/records/checklist/checklist-1',
    ])
    expect(calls.filter((c) => c.method !== 'GET').map((c) => c.body?.data)).toEqual([
      { ml: 250 },
      { items: { walk: true } },
      { items: { walk: true, gratitude: true } },
    ])
    // The fallback has no medicine action, so no medicine or legacy log was ever requested again.
    expect(medicineReads(calls)).toEqual(['GET /api/records/medicine'])
  })

  it('mounts read-only in structured mode, then one medicine click adds exactly one structured write before the checklist write', async () => {
    // A stale false flag: the saved medicine makes structured mode effective, but Home never repairs it.
    signIn('Elena Rose', { onboardingCompleted: true, structuredMedicines: false, medicines: ['Vitamin D'] })
    const calls = mockApi({ medicine: [medicineRow] })
    const user = userEvent.setup()
    wrap(<Home />)

    const mark = await within(card()).findByRole('button', { name: 'Mark taken for Morning routine at 08:00' })
    await waitFor(() => expect(calls.some((c) => path(c) === '/api/records/checklist')).toBe(true))
    expectQuietMount(calls)
    expect(medicineReads(calls)).toEqual(['GET /api/records/medicine', 'GET /api/records/medicine_log'])

    await user.click(mark)
    await waitFor(() => expect(within(card()).getByText('Taken')).toBeInTheDocument())
    expect(writes(calls)).toEqual(['POST /api/records/medicine_log'])
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      clientId: scheduledClientId(MEDICINE_ID, TODAY, '08:00'),
      date: TODAY,
      data: { medicineId: MEDICINE_ID, scheduledTime: '08:00', status: 'taken', loggedAt: NOW.toISOString() },
    })

    await user.click(screen.getByLabelText(/Morning walk/))
    await waitFor(() => expect(writes(calls)).toHaveLength(2))
    expect(writes(calls)).toEqual(['POST /api/records/medicine_log', 'POST /api/records/checklist'])
    expect(calls.some((c) => path(c).startsWith('/api/me') && c.method !== 'GET')).toBe(false)
    expect(calls.some((c) => path(c).startsWith('/api/records/med_log'))).toBe(false)
    const stored = JSON.parse(localStorage.getItem('bloomly.user') ?? '{}') as { profile?: Record<string, unknown> }
    expect(stored.profile?.structuredMedicines).toBe(false)
  })
})
