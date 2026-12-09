/**
 * Phase 8 route and hub compatibility (task 17.1): the three concrete care pages win over the
 * placeholder, Health and My Life tiles keep their hrefs, the header back control returns to the hub,
 * PCOS, fatty-liver, lab-result, appointment and health-note views keep their behavior, and Home only
 * swaps in the "Medicines & supplements" card.
 * Requirements 1.1, 1.2, 1.3, 1.4, 6.22, 8.21, 8.22, 18.17.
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

/** Read-only in-memory records API, same shape as the wellness-ui fake. Writes are recorded and echoed. */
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

afterEach(() => {
  user = CHOSEN_USER
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Phase 8 hub tiles', () => {
  it('Health and My Life keep every existing tile href, including the three Phase 8 routes', async () => {
    fakeApi()
    renderAt('/health')
    expect(hrefs(await screen.findByRole('region', { name: 'Modules' }))).toEqual([
      '/health/period-tracker',
      // Condition modules follow the alphabetical catalogue: Fatty liver before PCOS.
      '/health/fatty-liver-hub',
      '/health/pcos-hub',
      '/health/mood',
      '/health/sleep',
      '/health/fitness',
      '/health/medical-history',
      '/health/medicines',
    ])
    // Life hub is a separate route; navigate through the app nav to keep one mount.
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

describe('Condition hubs stay private', () => {
  it('Health lists no condition tile for a user who chose none', async () => {
    user = NO_CONDITION_USER
    fakeApi()
    renderAt('/health')
    expect(hrefs(await screen.findByRole('region', { name: 'Modules' }))).toEqual([
      '/health/period-tracker',
      '/health/mood',
      '/health/sleep',
      '/health/fitness',
      '/health/medical-history',
      '/health/medicines',
    ])
    expect(screen.queryByText('Open PCOS Hub')).not.toBeInTheDocument()
    expect(screen.queryByText(/Fatty Liver/i)).not.toBeInTheDocument()
  })

  it.each(['/health/pcos-hub', '/health/fatty-liver-hub'])('%s is NotFound for a user who did not choose it', async (route) => {
    user = NO_CONDITION_USER
    fakeApi()
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: 'We could not find that page' })).toBeInTheDocument()
    expect(screen.queryByText(/PCOS|Fatty Liver/i)).not.toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Bloomly'))
  })
})

describe('Phase 8 concrete routes', () => {
  it.each([
    ['/health/medicines', 'Medicines', 'Health', () => screen.findByRole('heading', { level: 2, name: 'Medicines' })],
    ['/health/medical-history', 'Medical History', 'Health', () => screen.findByText('Your history entries')],
    ['/life/private-vault', 'Private Vault', 'My Life', () => screen.findByRole('button', { name: 'Unlock' })],
  ])('%s renders the %s page under the header, and Go back returns to %s', async (route, title, hubTitle, pageMarker) => {
    fakeApi()
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(await pageMarker()).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(await screen.findByRole('heading', { level: 1, name: hubTitle })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Modules' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go back' })).not.toBeInTheDocument()
  })

  // Phase 9 (task 4.15) gave Weekly Planner a concrete route, and no nav module is left on the placeholder.
  it('the Weekly Planner tile reaches its Phase 9 page while the Vault tile reaches the concrete page', async () => {
    fakeApi()
    renderAt('/life/weekly-planner')
    expect(await screen.findByRole('heading', { level: 2, name: 'Weekly Planner' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Weekly Planner' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    fireEvent.click(within(await screen.findByRole('region', { name: 'Modules' })).getByRole('link', { name: /^Private Vault\b/ }))
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  })

  it('an unknown health subroute shows NotFound, not a Phase 8 page', async () => {
    fakeApi()
    renderAt('/health/medicine')
    expect(await screen.findByRole('heading', { name: 'We could not find that page' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'Medicines' })).not.toBeInTheDocument()
  })
})

describe('Existing health views keep their behavior', () => {
  const seed: Seed[] = [
    { type: 'lab_result', date: rel(-90), data: { test: 'alt', value: 60, unit: 'U/L' } },
    { type: 'lab_result', date: rel(-10), data: { test: 'alt', value: 48, unit: 'U/L', labName: 'City Lab' } },
    { type: 'health_note', date: rel(-1), data: { hub: 'liver', title: 'Liver only', body: 'x' } },
    { type: 'health_note', date: rel(-1), data: { hub: 'pcos', title: 'Mine', body: 'y' } },
    { type: 'appointment', date: rel(1), data: { doctor: 'Dr Rao', time: '09:30', hub: 'pcos' } },
  ]

  it('PCOS hub shows only its notes and its appointment', async () => {
    fakeApi(seed)
    renderAt('/health/pcos-hub')
    expect(await screen.findByRole('heading', { level: 1, name: 'PCOS Hub' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Mine' })).toBeInTheDocument()
    expect(screen.queryByText('Liver only')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dr Rao' })).toBeInTheDocument()
    expect(screen.getAllByText(/does not diagnose or treat PCOS/).length).toBeGreaterThan(0)
  })

  it('Fatty Liver hub shows lab history and its own notes; Appointments lists the hub visit', async () => {
    fakeApi(seed)
    renderAt('/health/fatty-liver-hub')
    expect(await screen.findByRole('heading', { level: 1, name: 'Fatty Liver Hub' })).toBeInTheDocument()
    const alt = await screen.findByRole('listitem', { name: 'ALT history' })
    expect(within(alt).getByText('48 U/L')).toBeInTheDocument()
    expect(within(alt).getByText(/down 12 from the result on/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Liver only' })).toBeInTheDocument()
    expect(screen.queryByText('Mine')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    fireEvent.click((await screen.findAllByRole('link', { name: /My Life/ }))[0])
    fireEvent.click(within(await screen.findByRole('region', { name: 'Modules' })).getByRole('link', { name: /^Appointments\b/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Appointments' })).toBeInTheDocument()
    expect(await screen.findByText('Tomorrow at 09:30')).toBeInTheDocument()
  })
})

describe('Home', () => {
  it('replaces only the medicine card and keeps the other Home cards, with no write on mount', async () => {
    const api = fakeApi()
    renderAt('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
    const card = await screen.findByRole('region', { name: 'Medicines & supplements' })
    expect(await within(card).findByText('No medicines or supplements yet', undefined, { timeout: 3000 })).toBeInTheDocument()
    for (const href of hrefs(card)) expect(href).toMatch(/^\/health\/medicines(?:[?#]|$)/)

    expect(screen.getByText(/Good (morning|afternoon|evening), Ana!/)).toBeInTheDocument()
    for (const name of ['Today at a glance', 'Your day', 'Instant sanctuary log']) expect(screen.getByRole('region', { name })).toBeInTheDocument()
    expect(screen.getByText('Daily fuel • gentle glow')).toBeInTheDocument()
    expect(screen.getByText("Today's mindful checklist")).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Water today' })).toBeInTheDocument()
    expect(hrefs(screen.getByRole('region', { name: 'Explore' }))).toEqual(['/health', '/nutrition', '/life', '/buddy'])

    await waitFor(() => expect(api.calls.some((c) => c.url.startsWith('/api/records/medicine'))).toBe(true))
    // BunnyRuntime's unlock engine may PATCH /api/me/profile on any page; Home itself writes no records.
    expect(api.calls.filter((c) => c.method !== 'GET' && c.url.startsWith('/api/records'))).toEqual([])
    expect(api.calls.filter((c) => c.url.includes('/records/med_log'))).toEqual([])
  })
})
