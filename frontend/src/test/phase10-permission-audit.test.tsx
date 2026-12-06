/**
 * Phase 10 task 17.4: audit of when the browser notification permission can be requested.
 * Validates: Requirements 4.6, 4.8, 27.7.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { BLOCKED_TEXT, PERMISSION_TEXT, TURN_ON_LABEL } from '../components/reminders/ReminderPermission'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { PRIVATE_NOTICE, REMINDER_COPY } from '../lib/reminders/copy'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

// Fake server: one profile that PATCH /me/profile shallow-merges into.
let profile: Record<string, unknown> = {}
const serverUser = () => ({ id: 'u1', email: 'a@b.co', name: 'Ana', profile })

const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = requestUrl(input)
  if (url === '/api/auth/login') return json({ token: 'tok', user: serverUser() })
  if (url.startsWith('/api/me/profile')) {
    profile = { ...profile, ...(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>) }
    return json(serverUser())
  }
  if (url.startsWith('/api/me')) return json(serverUser())
  return json([])
})

const constructed = vi.fn()
let requestResult: NotificationPermission = 'granted'
const requestPermissionSpy = vi.fn(async () => {
  if (requestResult !== 'default') stub.permission = requestResult
  return requestResult
})
const stub = Object.assign(
  function FakeNotification(this: unknown) {
    constructed()
  },
  { permission: 'default' as NotificationPermission, requestPermission: requestPermissionSpy },
)

function renderApp(start: { pathname: string; from: string }, signedIn: boolean) {
  if (signedIn) {
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(serverUser()))
  }
  render(
    <MemoryRouter initialEntries={[{ pathname: start.pathname, state: { from: start.from } }]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <App />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

function expectNoReminderTextOrAlert() {
  const text = document.body.textContent ?? ''
  for (const copy of Object.values(REMINDER_COPY)) {
    expect(text).not.toContain(copy.title)
    expect(text).not.toContain(copy.body)
  }
  expect(text).not.toContain(PRIVATE_NOTICE)
  expect(screen.queryAllByRole('alert')).toHaveLength(0)
  expect(constructed).not.toHaveBeenCalled()
}

// The full flow renders App, lazy routes, and several steps, so allow more than the 5s default.
const FLOW_TIMEOUT = 20_000

describe('Phase 10 permission audit', () => {
  beforeEach(() => {
    profile = {}
    stub.permission = 'default'
    requestResult = 'granted'
    vi.stubGlobal('fetch', fetchSpy)
    vi.stubGlobal('Notification', stub)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
    requestPermissionSpy.mockClear()
    constructed.mockClear()
    localStorage.clear()
  })

  it(
    'never requests permission through splash, sign-in, onboarding step 8, or opening Reminders; requests exactly once on Turn on reminders',
    async () => {
      profile = { onboardingStep: 7 }
      renderApp({ pathname: '/splash', from: '/login' }, false)

      // Initial load / splash.
      fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
      expect(requestPermissionSpy).not.toHaveBeenCalled()

      // Sign-in.
      const user = userEvent.setup()
      await user.type(await screen.findByLabelText('Email'), 'a@b.co')
      await user.type(screen.getByLabelText('Password'), 'password1')
      await user.click(screen.getByRole('button', { name: 'Sign in' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Your daily routine' })).toBeInTheDocument()
      expect(requestPermissionSpy).not.toHaveBeenCalled()

      // Onboarding step 8 (Notifications) and the remaining steps.
      await user.click(screen.getByRole('button', { name: 'Continue' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Notifications' })).toBeInTheDocument()
      expect(requestPermissionSpy).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button', { name: 'Continue' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Customize your bunny' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Skip' }))
      await user.click(await screen.findByRole('button', { name: 'Enter my sanctuary' }))
      // Lazy route under full-suite load can exceed the 1s findBy default; allow 20s.
      expect(await screen.findByRole('heading', { level: 1, name: 'Home' }, { timeout: 20_000 })).toBeInTheDocument()
      expect(requestPermissionSpy).not.toHaveBeenCalled()

      // Reminders screen: opening it asks nothing.
      await user.click(screen.getByRole('button', { name: 'Account menu' }))
      await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Reminders' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' }, { timeout: 20_000 })).toBeInTheDocument()
      expect(screen.getByText(PERMISSION_TEXT.default)).toBeInTheDocument()
      expect(requestPermissionSpy).not.toHaveBeenCalled()

      // Only activating Turn on reminders asks, and only once.
      await user.click(screen.getByRole('button', { name: TURN_ON_LABEL }))
      await waitFor(() => expect(requestPermissionSpy).toHaveBeenCalledTimes(1))
      await screen.findByRole('button', { name: 'Turn off reminders' })
      expect(requestPermissionSpy).toHaveBeenCalledTimes(1)
    },
    FLOW_TIMEOUT,
  )

  it.each(['denied', 'default'] as const)(
    'shows no in-app substitute when the browser answers %s',
    async (answer) => {
      requestResult = answer
      profile = { onboardingCompleted: true }
      renderApp({ pathname: '/splash', from: '/settings/reminders' }, true)
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

      expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' })).toBeInTheDocument()
      expect(requestPermissionSpy).not.toHaveBeenCalled()
      expectNoReminderTextOrAlert()

      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: TURN_ON_LABEL }))
      await waitFor(() => expect(requestPermissionSpy).toHaveBeenCalledTimes(1))

      // Only the existing permission-state hint appears.
      expect(await screen.findByText(BLOCKED_TEXT)).toBeInTheDocument()
      expect(screen.getByText(PERMISSION_TEXT[answer])).toBeInTheDocument()
      expect(screen.getByRole('button', { name: TURN_ON_LABEL })).toBeInTheDocument()
      expect(requestPermissionSpy).toHaveBeenCalledTimes(1)
      expectNoReminderTextOrAlert()
    },
    FLOW_TIMEOUT,
  )
})
