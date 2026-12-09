/**
 * Phase 9 route, hub and earlier-feature compatibility (task 12.1): the AI Buddy and My Life tiles keep their
 * hrefs, the five concrete pages win over the placeholder without writing on mount, the planner shows a
 * seeded task by reference, and the earlier Tasks, Appointments, Habit Garden, Notes, PCOS, Fatty Liver,
 * Home, food scan and voice diary views still render.
 * Requirements 1.5, 1.6, 9.10, 18.15.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'

const TODAY = todayISO()
const rel = (n: number) => toISO(addDays(parseISO(TODAY), n))
const CHOSEN_USER: User = {
  id: 'u1',
  email: 'a@b.c',
  name: 'Ana Rose',
  profile: { onboardingCompleted: true, conditions: ['PCOS', 'Fatty liver'] },
}
/** A user who chose no condition: no condition hub tiles, cards or routes. */
const NO_CONDITION_USER: User = { ...CHOSEN_USER, profile: { onboardingCompleted: true, conditions: [] } }
let user: User = CHOSEN_USER

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** Read-only in-memory records API (Phase 8 harness). Writes are recorded and echoed. */
function fakeApi(seed: Seed[] = []) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, url })
    if (url.startsWith('/api/me')) return json(user)
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json([])
    const [, type, , qs] = m
    if (method !== 'GET') return json({ id: 'echo', type, clientId: null, date: TODAY, data: {}, createdAt: '', updatedAt: '' })
    const q = new URLSearchParams(qs ?? '')
    const from = q.get('from') ?? '0000'
    const to = q.get('to') ?? '9999'
    return json(store.filter((r) => r.type === type && (!r.date || (r.date >= from && r.date <= to))))
  })
  vi.stubGlobal('fetch', fn)
  return { calls }
}

function renderAt(route: string) {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: route } }]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <App />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
}

const hrefs = (region: HTMLElement) => within(region).getAllByRole('link').map((a) => a.getAttribute('href'))
const PLACEHOLDER = 'This space is blooming soon'
/** BunnyRuntime's unlock engine may PATCH the profile on any page; anything else that is not a GET is a page write. */
const pageWrites = (calls: Call[]) => calls.filter((c) => c.method !== 'GET' && !(c.method === 'PATCH' && c.url.startsWith('/api/me/profile')))

const SEED: Seed[] = [
  { type: 'task', date: TODAY, data: { title: 'Seeded errand' } },
  { type: 'appointment', date: rel(1), data: { doctor: 'Dr Rao', time: '09:30', hub: 'pcos' } },
  { type: 'habit', date: rel(-7), data: { name: 'Seeded stretch', plant: 'tulip' } },
  { type: 'note', date: rel(-1), data: { kind: 'text', title: 'Seeded thought', body: 'hello' } },
  { type: 'health_note', date: rel(-1), data: { hub: 'pcos', title: 'Pcos note', body: 'y' } },
  { type: 'health_note', date: rel(-1), data: { hub: 'liver', title: 'Liver note', body: 'x' } },
]

afterEach(() => {
  user = CHOSEN_USER
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Phase 9 hub tiles', () => {
  it('AI Buddy and My Life keep every tile href in order', async () => {
    fakeApi()
    renderAt('/buddy')
    expect(await screen.findByRole('heading', { level: 1, name: 'AI Buddy' })).toBeInTheDocument()
    expect(hrefs(await screen.findByRole('region', { name: 'Modules' }))).toEqual([
      '/buddy/chat',
      '/buddy/voice-assistant',
      '/buddy/remember-this',
      '/buddy/character-customization',
      '/buddy/daily-check-in',
    ])
    fireEvent.click(screen.getAllByRole('link', { name: /My Life/ })[0])
    expect(await screen.findByRole('heading', { level: 1, name: 'My Life' })).toBeInTheDocument()
    expect(hrefs(await screen.findByRole('region', { name: 'Modules' }))).toEqual([
      '/life/notes',
      '/life/tasks',
      '/life/weekly-planner',
      '/life/voice-diary',
      '/life/habit-garden',
      '/life/private-vault',
      '/life/appointments',
      '/life/partner',
    ])
  })
})

describe('Phase 9 concrete pages', () => {
  it.each([
    ['/buddy/chat', 'Chat'],
    ['/buddy/voice-assistant', 'Voice Assistant'],
    ['/buddy/remember-this', 'Remember This'],
    ['/buddy/daily-check-in', 'Daily Check-in'],
    ['/life/weekly-planner', 'Weekly Planner'],
  ])('%s beats the placeholder and makes no write on mount', async (route, title) => {
    const api = fakeApi(SEED)
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect((await screen.findAllByRole('heading', { level: 2, name: title })).length).toBeGreaterThan(0)
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
    await waitFor(() => expect(api.calls.length).toBeGreaterThan(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(pageWrites(api.calls)).toEqual([])
  })

  it('Weekly Planner shows the seeded task on today, linking to /life/tasks', async () => {
    fakeApi(SEED)
    renderAt('/life/weekly-planner')
    const link = await screen.findByRole('link', { name: /Seeded errand/ })
    expect(link).toHaveAttribute('href', '/life/tasks')
    expect(link.closest('section')).toHaveAttribute('aria-current', 'date')
  })
})

describe('Condition hubs stay private', () => {
  it.each(['/health/pcos-hub', '/health/fatty-liver-hub'])('%s is NotFound for a user who did not choose it', async (route) => {
    user = NO_CONDITION_USER
    fakeApi(SEED)
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: 'We could not find that page' })).toBeInTheDocument()
    expect(screen.queryByText(/PCOS|Fatty Liver/i)).not.toBeInTheDocument()
    // The title updates after the heading renders; under load it can lag, so wait for it (same assertion).
    await waitFor(() => expect(document.title).toBe('Bloomly'), { timeout: 20_000 })
  }, 30_000)
})

describe('Earlier features keep their behavior', () => {
  it.each([
    ['/life/tasks', 'Tasks', 'Seeded errand'],
    ['/life/appointments', 'Appointments', 'Tomorrow at 09:30'],
    ['/life/habit-garden', 'Habit Garden', 'Seeded stretch'],
    ['/life/notes', 'Notes', 'Seeded thought'],
    ['/health/pcos-hub', 'PCOS Hub', 'Pcos note'],
    ['/health/fatty-liver-hub', 'Fatty Liver Hub', 'Liver note'],
  ])('%s renders %s with its seeded data', async (route, title, seeded) => {
    fakeApi(SEED)
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect((await screen.findAllByText(seeded, undefined, { timeout: 3000 })).length).toBeGreaterThan(0)
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  })

  it.each([
    ['/nutrition/food-scanner', 'Food Scanner'],
    ['/life/voice-diary', 'Voice Diary'],
  ])('%s still renders the %s page', async (route, title) => {
    fakeApi()
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 2, name: title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'We could not find that page' })).not.toBeInTheDocument()
  })

  it('Home keeps the medicine card and the other cards, with no record write on mount', async () => {
    const api = fakeApi()
    renderAt('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Medicines & supplements' })).toBeInTheDocument()
    for (const name of ['Today at a glance', 'Your day', 'Instant sanctuary log']) expect(screen.getByRole('region', { name })).toBeInTheDocument()
    expect(hrefs(screen.getByRole('region', { name: 'Explore' }))).toEqual(['/health', '/nutrition', '/life', '/buddy'])
    await waitFor(() => expect(api.calls.some((c) => c.url.startsWith('/api/records/medicine'))).toBe(true))
    expect(api.calls.filter((c) => c.method !== 'GET' && c.url.startsWith('/api/records'))).toEqual([])
  })
})
