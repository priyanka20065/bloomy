/** Phase 7 scaffold routes: the four new pages resolve with the right header, and My Life lists them. */
import { fireEvent, render, screen } from '@testing-library/react'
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
const fetchSpy = vi.fn(async (input: RequestInfo | URL) => (String(input).startsWith('/api/me') ? json(user) : json([])))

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

describe('Phase 7 routes', () => {
  beforeEach(() => vi.stubGlobal('fetch', fetchSpy))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })
  it.each([
    ['/life/notes', 'Notes'],
    ['/life/tasks', 'Tasks'],
    ['/life/habit-garden', 'Habit Garden'],
    ['/life/appointments', 'Appointments'],
  ])('%s shows the %s page with a back button', async (route, title) => {
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.queryByText('This space is blooming soon')).not.toBeInTheDocument()
  })
  it('My Life lists the four tiles', async () => {
    renderAt('/life')
    for (const t of ['Notes', 'Tasks', 'Habit Garden', 'Appointments']) expect((await screen.findAllByText(t)).length).toBeGreaterThan(0)
  })
  it('an unknown life page still shows the not-found or placeholder page', async () => {
    renderAt('/life/xyz')
    expect(await screen.findByText(/page|blooming/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Notes' })).not.toBeInTheDocument()
  })
})
