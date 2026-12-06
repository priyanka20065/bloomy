import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { todayISO } from '../lib/dates'
import { Home } from '../pages/Home'

const today = todayISO()
const rec = (id: string, data: Record<string, unknown>, createdAt = '') => ({ id, type: 'x', clientId: null, date: today, data, createdAt, updatedAt: '' })

function mockApi(seed: Record<string, unknown[]> = {}, failAll = false) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (failAll) return new Response(JSON.stringify({ error: 'down' }), { status: 500 })
      const type = /\/api\/records\/([a-z_]+)/.exec(url)?.[1] ?? ''
      return new Response(JSON.stringify(seed[type] ?? []), { status: 200 })
    }),
  )
}

function renderHome() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: null }))
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <Home />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return screen.getByRole('region', { name: 'Today at a glance' })
}

afterEach(() => vi.unstubAllGlobals())

describe('Home today cards', () => {
  it('shows the latest mood (later time wins) and the check-in count', async () => {
    mockApi({ mood_log: [rec('a', { mood: 'happy', time: '08:00' }, '1'), rec('b', { mood: 'tired', time: '21:30' }, '2')] })
    const glance = renderHome()
    expect(await within(glance).findByText(/Tired/)).toBeInTheDocument()
    expect(within(glance).queryByText(/Happy/)).toBeNull()
    expect(within(glance).getByText(/at 21:30/)).toBeInTheDocument()
    expect(within(glance).getByText(/2 check-ins today/)).toBeInTheDocument()
    expect(within(glance).getByRole('link', { name: 'Log another' })).toHaveAttribute('href', '/health/mood')
  })

  it('prompts for a check-in and links to the three screens when nothing is logged', async () => {
    mockApi()
    const glance = renderHome()
    expect(await within(glance).findByText('How are you feeling?')).toBeInTheDocument()
    expect(await within(glance).findByText('How did you sleep?')).toBeInTheDocument()
    expect(within(glance).getByRole('link', { name: 'Check in' })).toHaveAttribute('href', '/health/mood')
    expect(within(glance).getByRole('link', { name: 'Log sleep' })).toHaveAttribute('href', '/health/sleep')
    expect(within(glance).getByRole('link', { name: 'Log steps or a workout' })).toHaveAttribute('href', '/health/fitness')
    expect(within(glance).getByRole('progressbar', { name: 'Steps today: 0 of 7,000' })).toHaveAttribute('aria-valuenow', '0')
  })

  it('shows sleep duration and quality label', async () => {
    mockApi({ sleep_log: [rec('s', { durationMin: 450, quality: 4 })] })
    const glance = renderHome()
    expect(await within(glance).findByText(/7h 30m/)).toBeInTheDocument()
    expect(within(glance).getByText(/Good quality/)).toBeInTheDocument()
    expect(within(glance).getByRole('link', { name: 'Sleep details' })).toHaveAttribute('href', '/health/sleep')
  })

  it('falls back to the check-in sleep hours', async () => {
    mockApi({ wellness_log: [rec('w', { sleepHours: 6.5 })] })
    const glance = renderHome()
    expect(await within(glance).findByText(/6h 30m/)).toBeInTheDocument()
  })

  it('shows steps against the default goal', async () => {
    mockApi({ steps_log: [rec('t', { steps: 5000 })] })
    const glance = renderHome()
    const ring = await within(glance).findByRole('progressbar', { name: 'Steps today: 5,000 of 7,000' })
    expect(ring).toHaveAttribute('aria-valuenow', '71')
  })

  it('sums activity logs and ignores the check-in minutes', async () => {
    mockApi({
      activity_log: [rec('a1', { durationMin: 20 }), rec('a2', { durationMin: 15 })],
      wellness_log: [rec('w', { exerciseMin: 50 })],
    })
    const glance = renderHome()
    await waitFor(() => expect(within(glance).getByTestId('active-min')).toHaveTextContent('35 active min'))
  })

  it('stays quiet when every load fails and the rest of Home still renders', async () => {
    mockApi({}, true)
    const glance = renderHome()
    await waitFor(() => expect(within(glance).getAllByText('Could not load right now.')).toHaveLength(3))
    expect(within(glance).getAllByRole('button', { name: 'Try again' })).toHaveLength(3)
    expect(screen.getByRole('region', { name: 'Explore' })).toBeInTheDocument()
  })
})
