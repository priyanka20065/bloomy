/** Phase 8 scaffold routes: concrete care pages win route precedence, hub links stay stable, and the locked Vault does not fetch protected data. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'

const profile = { onboardingCompleted: true }
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile }
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const fetchSpy = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) =>
  requestUrl(input).startsWith('/api/me') ? json(user) : json([]),
)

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

function isProtectedVaultRequest(input: RequestInfo | URL, init?: RequestInit): boolean {
  const url = new URL(requestUrl(input), 'http://localhost')
  if (url.pathname.startsWith('/api/records/vault_item')) return true
  if (url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') return true
  if (url.pathname.startsWith('/api/files/')) return true
  return url.pathname === '/api/files' && init?.body instanceof FormData && init.body.get('purpose') === 'vault'
}

describe('Phase 8 routes', () => {
  beforeEach(() => vi.stubGlobal('fetch', fetchSpy))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  it.each([
    ['/health/medicines', 'Medicines', 'Routine times are stored in Bloomly. When you choose this in Reminders settings, Bloomly can use them for reminders while the app is open.'],
    ['/health/medical-history', 'Medical History', 'Your history entries'],
  ])('%s reaches the concrete %s page before ModulePlaceholder', async (route, title, pageText) => {
    renderAt(route)

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.getByText(pageText)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.queryByText('This space is blooming soon')).not.toBeInTheDocument()
  })

  it('/health/medicines shows the page heading, safety notice, and empty state', async () => {
    renderAt('/health/medicines')

    expect(await screen.findByRole('heading', { level: 2, name: 'Medicines' })).toBeInTheDocument()
    expect(screen.getByText(/^Bloomly is a personal organizer\. It does not prescribe or diagnose\./)).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument()
  })

  it('reaches the concrete locked Private Vault gate before ModulePlaceholder', async () => {
    renderAt('/life/private-vault')

    expect(await screen.findByRole('heading', { level: 1, name: 'Private Vault' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Private Vault' })).toBeInTheDocument()
    expect(screen.getByLabelText('Account password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.queryByText('This space is blooming soon')).not.toBeInTheDocument()
  })

  it('keeps the Phase 8 Health hub tile hrefs', async () => {
    renderAt('/health')

    const modules = await screen.findByRole('region', { name: 'Modules' })
    expect(within(modules).getByRole('link', { name: /^Medicines\b/ })).toHaveAttribute('href', '/health/medicines')
    expect(within(modules).getByRole('link', { name: /^Medical History\b/ })).toHaveAttribute('href', '/health/medical-history')
  })

  it('keeps the Private Vault My Life hub tile href', async () => {
    renderAt('/life')

    const modules = await screen.findByRole('region', { name: 'Modules' })
    expect(within(modules).getByRole('link', { name: /^Private Vault\b/ })).toHaveAttribute('href', '/life/private-vault')
  })

  it('makes no protected Vault request while the Vault gate is locked', async () => {
    renderAt('/life/private-vault')

    expect(await screen.findByText('Vault locked.')).toHaveAttribute('role', 'status')
    expect(screen.getByLabelText('Account password')).toBeInTheDocument()
    expect(fetchSpy.mock.calls.map(([input]) => requestUrl(input))).toContain('/api/me')
    expect(fetchSpy.mock.calls.filter(([input, init]) => isProtectedVaultRequest(input, init))).toHaveLength(0)
  })
})
