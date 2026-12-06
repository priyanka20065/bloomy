/**
 * Phase 10 route and earlier-feature compatibility (task 17.7): the Reminders route and its avatar-menu entry,
 * every hub tile href still resolving to a real page, and the lazy-loaded earlier pages keeping their view.
 * Requirements 3.1, 3.2, 20.1, 27.1.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { HUBS } from '../lib/nav'

// Each test mounts the whole lazy-loaded app; allow for slow chunk loading on a busy machine.
const LAZY_TIMEOUT = 20_000

const TODAY = todayISO()
const rel = (n: number) => toISO(addDays(parseISO(TODAY), n))
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana Rose', profile: { onboardingCompleted: true } }

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** Read-only in-memory records API (same harness as Phase 8 and 9). Writes are echoed. */
function fakeApi(seed: Seed[] = []) {
  const store: Rec[] = seed.map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      const method = init?.method ?? 'GET'
      if (url.startsWith('/api/me')) return json(user)
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
      if (!m) return json([])
      const [, type, , qs] = m
      if (method !== 'GET') return json({ id: 'echo', type, clientId: null, date: TODAY, data: {}, createdAt: '', updatedAt: '' })
      const q = new URLSearchParams(qs ?? '')
      const from = q.get('from') ?? '0000'
      const to = q.get('to') ?? '9999'
      return json(store.filter((r) => r.type === type && (!r.date || (r.date >= from && r.date <= to))))
    }),
  )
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
const NOT_FOUND = 'We could not find that page'

const SEED: Seed[] = [
  { type: 'appointment', date: rel(1), data: { doctor: 'Dr Rao', time: '09:30' } },
  { type: 'habit', date: rel(-7), data: { name: 'Seeded stretch', plant: 'tulip' } },
  { type: 'task', date: TODAY, data: { title: 'Seeded errand' } },
]

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Reminders route and avatar menu', () => {
  it('/settings/reminders renders the Reminders page', async () => {
    fakeApi()
    renderAt('/settings/reminders')
    expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' }, { timeout: 10_000 })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 2, name: 'Reminders' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: NOT_FOUND })).not.toBeInTheDocument()
  }, LAZY_TIMEOUT)

  it('the avatar menu has a Reminders menuitem that opens /settings/reminders', async () => {
    fakeApi()
    renderAt('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' }, { timeout: 10_000 })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Reminders' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' }, { timeout: 10_000 })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 2, name: 'Reminders' })).toBeInTheDocument()
  }, LAZY_TIMEOUT)
})

describe('Hub tiles still resolve', () => {
  it.each(Object.values(HUBS).map((h) => [h.tab, h.modules.map((m) => `/${h.tab}/${m.slug}`)] as const))(
    '%s hub renders a link for each tile href',
    async (tab, expected) => {
      fakeApi()
      renderAt(`/${tab}`)
      expect(await screen.findByRole('region', { name: 'Modules' }, { timeout: 10_000 })).toBeInTheDocument()
      expect(hrefs(screen.getByRole('region', { name: 'Modules' }))).toEqual(expected)
    },
    LAZY_TIMEOUT,
  )

  const tiles = Object.values(HUBS).flatMap((h) => h.modules.map((m) => [`/${h.tab}/${m.slug}`, m.title] as const))
  it.each(tiles)('%s resolves to the %s page, not NotFound or the placeholder', async (route, title) => {
    fakeApi()
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title }, { timeout: 10_000 })).toBeInTheDocument()
    expect((await screen.findAllByRole('heading', { level: 2 })).length).toBeGreaterThan(0)
    expect(screen.queryByRole('heading', { name: NOT_FOUND })).not.toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  }, LAZY_TIMEOUT)
})

describe('Earlier pages keep their view after lazy loading', () => {
  it.each([
    ['/nutrition/hydration', 'Hydration', () => screen.findByRole('heading', { level: 2, name: 'Daily goal' })],
    ['/nutrition/meal-diary', 'Meal Diary', () => screen.findByRole('heading', { level: 2, name: 'Quick add' })],
    ['/health/mood', 'Mood & Journal', () => screen.findByText('How are you feeling?')],
    ['/health/fitness', 'Fitness', () => screen.findByText('Move in the way that feels good today.')],
    ['/health/medicines', 'Medicines', () => screen.findByRole('heading', { level: 2, name: 'Medicines' })],
    ['/life/appointments', 'Appointments', () => screen.findByText('Tomorrow at 09:30')],
    ['/life/habit-garden', 'Habit Garden', async () => (await screen.findAllByText('Seeded stretch'))[0]],
    ['/life/weekly-planner', 'Weekly Planner', () => screen.findByRole('link', { name: /Seeded errand/ })],
  ])('%s renders %s with its signature element', async (route, title, signature) => {
    fakeApi(SEED)
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title }, { timeout: 10_000 })).toBeInTheDocument()
    expect(await signature()).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: NOT_FOUND })).not.toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  }, LAZY_TIMEOUT)
})
