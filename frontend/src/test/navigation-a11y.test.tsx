/** Skip link, focus management, route announcements and document titles (Requirements 22.1-22.5, 27.16). */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { documentTitleFor, routeTitleFor } from '../components/app/RouteAnnouncer'
import { SKIP_LINK_TEXT } from '../components/app/SkipLink'
import { AppLayout } from '../components/layout/AppLayout'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

const Page = ({ text }: { text: string }) => <p>{text}</p>

function renderLayout(initial: string) {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/" element={<Page text="Home page" />} />
                <Route path="/health" element={<Page text="Health page" />} />
                <Route path="/life" element={<Page text="Life page" />} />
                <Route path="/settings/reminders" element={<Page text="Reminders page" />} />
              </Route>
            </Routes>
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const liveRegion = () => document.querySelector('[role="status"][aria-live="polite"].sr-only') as HTMLElement

// Layout renders the full header, nav and bunny runtime, so allow more than the 5 s default.
const TIMEOUT = 20_000

describe('document titles', () => {
  it('derives Route_Titles and document titles from headerFor', () => {
    expect(routeTitleFor('/')).toBe('Home')
    expect(documentTitleFor('/')).toBe('Bloomly')
    expect(routeTitleFor('/health')).toBe('Health')
    expect(documentTitleFor('/health')).toBe('Health \u2013 Bloomly')
    expect(routeTitleFor('/settings/reminders')).toBe('Reminders')
    expect(documentTitleFor('/settings/reminders')).toBe('Reminders \u2013 Bloomly')
    expect(documentTitleFor('/nope/unknown')).toBe('Bloomly')
  })
})

describe('navigation accessibility in AppLayout', () => {
  beforeEach(() => {
    document.title = ''
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => (urlOf(input).startsWith('/api/me') ? json(user) : json([]))))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('makes the skip link the first tabbable element and moves focus to #main on Enter', async () => {
    const u = userEvent.setup()
    renderLayout('/')

    const main = document.getElementById('main')!
    expect(main).toHaveAttribute('tabindex', '-1')
    expect(main.tagName).toBe('MAIN')

    await u.tab()
    const skip = screen.getByRole('link', { name: SKIP_LINK_TEXT })
    expect(document.activeElement).toBe(skip)

    await u.keyboard('{Enter}')
    expect(document.activeElement).toBe(main)
  }, TIMEOUT)

  it('sets the title but neither moves focus nor announces on first render', async () => {
    renderLayout('/health')

    await screen.findByRole('heading', { level: 1, name: 'Health' })
    expect(document.title).toBe('Health \u2013 Bloomly')
    expect(document.activeElement).toBe(document.body)
    expect(liveRegion()).toBeEmptyDOMElement()
    // Give any (incorrect) deferred focus attempt a chance to run.
    await new Promise((r) => setTimeout(r, 100))
    expect(document.activeElement).toBe(document.body)
    expect(liveRegion()).toBeEmptyDOMElement()
  }, TIMEOUT)

  it('moves focus to the h1 and announces the Route_Title after navigating', async () => {
    renderLayout('/')
    expect(document.title).toBe('Bloomly')

    fireEvent.click(screen.getAllByRole('link', { name: /Health/ })[0])

    const h1 = await screen.findByRole('heading', { level: 1, name: 'Health' })
    await waitFor(() => expect(document.activeElement).toBe(h1))
    await waitFor(() => expect(liveRegion()).toHaveTextContent(/^Health$/))
    expect(liveRegion()).toHaveAttribute('aria-live', 'polite')
    expect(document.title).toBe('Health \u2013 Bloomly')

    fireEvent.click(screen.getAllByRole('link', { name: /My Life/ })[0])
    const h1Life = await screen.findByRole('heading', { level: 1, name: 'My Life' })
    await waitFor(() => expect(document.activeElement).toBe(h1Life))
    await waitFor(() => expect(liveRegion()).toHaveTextContent(/^My Life$/))
    expect(document.title).toBe('My Life \u2013 Bloomly')
  }, TIMEOUT)

  it('sets "Reminders – Bloomly" for the reminders settings route', async () => {
    renderLayout('/settings/reminders')
    await screen.findByRole('heading', { level: 1, name: 'Reminders' })
    expect(document.title).toBe('Reminders \u2013 Bloomly')
  }, TIMEOUT)
})
