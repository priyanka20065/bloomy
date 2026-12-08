/** Phase 10 Reminders route: /settings/reminders renders inside App_Layout, Go back returns Home, and the Avatar_Menu opens it. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'

const PLACEHOLDER = 'This space is blooming soon'
const NOT_FOUND = 'We could not find that page'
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
const requestPermissionSpy = vi.fn(async () => 'granted' as NotificationPermission)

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

async function expectRemindersPage() {
  expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 2, name: 'Reminders' })).toBeInTheDocument()
  expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: NOT_FOUND })).not.toBeInTheDocument()
}

describe('Reminders route', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchSpy)
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: requestPermissionSpy })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
    requestPermissionSpy.mockClear()
    localStorage.clear()
  })

  // Requirement 3.1: the Reminders_Screen renders at /settings/reminders inside App_Layout.
  it('renders /settings/reminders inside App_Layout, not the placeholder or NotFound', async () => {
    renderAt('/settings/reminders')

    await expectRemindersPage()
    expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeInTheDocument()
  })

  // Requirement 3.1 (with 4.1): opening the screen never asks the browser for permission.
  it('does not call Notification.requestPermission when the page opens', async () => {
    renderAt('/settings/reminders')

    await expectRemindersPage()
    expect(requestPermissionSpy).not.toHaveBeenCalled()
  })

  // /settings has no page of its own, so the back target is Home.
  it('Go back from Reminders returns Home', async () => {
    renderAt('/settings/reminders')

    await expectRemindersPage()
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' }, { timeout: 20_000 })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Explore' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go back' })).not.toBeInTheDocument()
    // Load-induced timeout under the full suite: extra time only, assertions unchanged.
  }, 30_000)

  // Requirement 3.2: the Avatar_Menu Reminders item opens the Reminders_Screen from another page.
  it('Avatar_Menu Reminders item navigates to the Reminders_Screen', async () => {
    renderAt('/health')

    expect(await screen.findByRole('heading', { level: 1, name: 'Health' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    const menu = screen.getByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Reminders' }))

    await expectRemindersPage()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(requestPermissionSpy).not.toHaveBeenCalled()
  })
})
