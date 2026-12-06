/** Phase 9 routes: the five concrete pages win over ModulePlaceholder, hub tile hrefs stay stable, and Go back returns to the hub. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'

const PLACEHOLDER = 'This space is blooming soon'
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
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

describe('Phase 9 routes', () => {
  beforeEach(() => vi.stubGlobal('fetch', fetchSpy))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  // Requirements 1.1–1.5: each route reaches its own page, with the hub header title and Go back.
  it.each([
    ['/buddy/chat', 'Chat'],
    ['/buddy/voice-assistant', 'Voice Assistant'],
    ['/buddy/remember-this', 'Remember This'],
    ['/buddy/daily-check-in', 'Daily Check-in'],
    ['/life/weekly-planner', 'Weekly Planner'],
  ])('%s reaches the concrete %s page before ModulePlaceholder', async (route, title) => {
    renderAt(route)

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2, name: title }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  })

  // Requirement 1.6: the AI Buddy hub tiles keep pointing at the Phase 9 routes.
  it('keeps the AI Buddy hub tile hrefs', async () => {
    renderAt('/buddy')

    const modules = await screen.findByRole('region', { name: 'Modules' })
    expect(within(modules).getByRole('link', { name: /^Chat\b/ })).toHaveAttribute('href', '/buddy/chat')
    expect(within(modules).getByRole('link', { name: /^Voice Assistant\b/ })).toHaveAttribute('href', '/buddy/voice-assistant')
    expect(within(modules).getByRole('link', { name: /^Remember This\b/ })).toHaveAttribute('href', '/buddy/remember-this')
    expect(within(modules).getByRole('link', { name: /^Daily Check-in\b/ })).toHaveAttribute('href', '/buddy/daily-check-in')
    expect(within(modules).getByRole('link', { name: /^Character Customization\b/ })).toHaveAttribute(
      'href',
      '/buddy/character-customization',
    )
  })

  // Requirement 1.6: the My Life hub tile keeps pointing at the planner, next to the earlier tiles.
  it('keeps the Weekly Planner My Life hub tile href', async () => {
    renderAt('/life')

    const modules = await screen.findByRole('region', { name: 'Modules' })
    expect(within(modules).getByRole('link', { name: /^Weekly Planner\b/ })).toHaveAttribute('href', '/life/weekly-planner')
    expect(within(modules).getByRole('link', { name: /^Private Vault\b/ })).toHaveAttribute('href', '/life/private-vault')
  })

  // Unknown slugs fall through `:tab/:slug` to ModulePlaceholder, which renders NotFound for unknown modules.
  it('shows NotFound for an unknown /buddy slug', async () => {
    renderAt('/buddy/xyz')

    expect(await screen.findByRole('heading', { name: 'We could not find that page' })).toBeInTheDocument()
    expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  })

  it.each([
    ['/buddy/chat', 'Chat', 'AI Buddy', /^Chat\b/],
    ['/life/weekly-planner', 'Weekly Planner', 'My Life', /^Weekly Planner\b/],
  ])('Go back from %s returns to the %s hub', async (route, title, hubTitle, tile) => {
    renderAt(route)

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))

    expect(await screen.findByRole('heading', { level: 1, name: hubTitle })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go back' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Modules' })).getByRole('link', { name: tile })).toBeInTheDocument()
  })
})
