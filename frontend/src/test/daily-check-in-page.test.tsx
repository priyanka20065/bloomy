/** /buddy/daily-check-in page composition (load, save, failed save with retry, load error) and the /buddy landing links. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { DAILY_CHECK_IN_COPY } from '../components/wellness/DailyCheckIn'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { CHECK_IN_ERRORS } from '../lib/hooks/useDailyCheckIn'
import { LOADING_CHECK_IN } from '../pages/DailyCheckIn'

const TODAY = '2026-05-12'
const STAMP = '2026-05-12T08:00:00.000Z'
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

type Handler = (init?: RequestInit) => Response | Promise<Response>
interface Call {
  key: string
  body: { clientId?: string; date?: string; data?: Record<string, unknown> } | undefined
}

let routes: Record<string, Handler> = {}
let calls: Call[] = []

const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = requestUrl(input)
  if (url.startsWith('/api/me')) return json(user)
  const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`
  calls.push({ key, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
  const handler = routes[key]
  return handler ? handler(init) : json([])
})

const callsTo = (key: string) => calls.filter((c) => c.key === key)
const row = (data: Record<string, unknown>, id = 'w1') => ({
  id, type: 'wellness_log', clientId: `wellness_log-${TODAY}`, date: TODAY, data, createdAt: STAMP, updatedAt: STAMP,
})
/** Echoes a created wellness_log back as a RecordView, as the Record API does. */
const echoCreate: Handler = (init) => {
  const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> }
  return json(row(body.data, 'new-1'))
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

const form = () => screen.getByRole('form', { name: DAILY_CHECK_IN_COPY.title })
function fillAndSave() {
  fireEvent.click(within(form()).getByRole('radio', { name: 'Happy' }))
  fireEvent.click(within(form()).getByRole('radio', { name: 'Energy: 4' }))
  fireEvent.change(within(form()).getByRole('textbox', { name: 'Reflection (optional)' }), { target: { value: 'A calm walk' } })
  fireEvent.click(within(form()).getByRole('button', { name: 'Save check-in' }))
}

describe('Daily Check-in page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 4, 12, 9, 30))
    calls = []
    routes = { 'GET /api/records/wellness_log': () => json([]), 'POST /api/records/wellness_log': echoCreate }
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fetchFake.mockClear()
  })

  // Requirements 11.1, 11.6, 16.1: loading, then today's stored check-in with the saved-today indicator.
  it('shows loading, then the form filled from today’s wellness_log', async () => {
    let open!: () => void
    const opened = new Promise<void>((resolve) => (open = resolve))
    routes['GET /api/records/wellness_log'] = async () => {
      await opened
      return json([row({ mood: 'calm', energy: 3 })])
    }
    renderAt('/buddy/daily-check-in')

    expect(await screen.findByText(LOADING_CHECK_IN)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Daily Check-in' })).toBeInTheDocument()
    open()

    expect(await screen.findByRole('form', { name: DAILY_CHECK_IN_COPY.title })).toBeInTheDocument()
    expect(within(form()).getByRole('radio', { name: 'Calm' })).toHaveAttribute('aria-checked', 'true')
    expect(within(form()).getByRole('radio', { name: 'Energy: 3' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText(DAILY_CHECK_IN_COPY.savedToday)).toBeInTheDocument()
    expect(screen.queryByText(LOADING_CHECK_IN)).not.toBeInTheDocument()
    expect(callsTo('GET /api/records/wellness_log')).toHaveLength(1)
  })

  // Requirements 11.1, 11.6: a save creates today's record with the per-day key and shows it as saved.
  it('saves with the wellness_log-<today> client id and shows the saved state', async () => {
    renderAt('/buddy/daily-check-in')
    await screen.findByText(DAILY_CHECK_IN_COPY.notSavedToday)

    fillAndSave()

    expect(await screen.findByText(DAILY_CHECK_IN_COPY.saved)).toBeInTheDocument()
    expect(screen.getByText(DAILY_CHECK_IN_COPY.savedToday)).toBeInTheDocument()
    const posts = callsTo('POST /api/records/wellness_log')
    expect(posts).toHaveLength(1)
    expect(posts[0].body).toMatchObject({
      clientId: `wellness_log-${TODAY}`,
      date: TODAY,
      data: { mood: 'happy', energy: 4, notes: 'A calm walk' },
    })
    expect(callsTo('PUT /api/records/wellness_log/new-1')).toHaveLength(0)
  })

  // Requirement 11.8: a failed save keeps the entered values and Try again re-sends them.
  it('keeps the values after a failed save and retries with Try again', async () => {
    let attempts = 0
    routes['POST /api/records/wellness_log'] = (init) => {
      attempts += 1
      return attempts === 1 ? json({ error: 'Server error' }, 500) : echoCreate(init)
    }
    renderAt('/buddy/daily-check-in')
    await screen.findByText(DAILY_CHECK_IN_COPY.notSavedToday)

    fillAndSave()

    expect(await screen.findByText(CHECK_IN_ERRORS.save)).toBeInTheDocument()
    expect(within(form()).getByRole('radio', { name: 'Happy' })).toHaveAttribute('aria-checked', 'true')
    expect(within(form()).getByRole('textbox', { name: 'Reflection (optional)' })).toHaveValue('A calm walk')
    expect(screen.getByText(DAILY_CHECK_IN_COPY.notSavedToday)).toBeInTheDocument()

    fireEvent.click(within(form()).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(DAILY_CHECK_IN_COPY.saved)).toBeInTheDocument()
    const posts = callsTo('POST /api/records/wellness_log')
    expect(posts).toHaveLength(2)
    expect(posts[1].body).toEqual(posts[0].body)
    expect(screen.queryByText(CHECK_IN_ERRORS.save)).not.toBeInTheDocument()
  })

  // Requirement 16.1: a failed load shows the error, and Try again reloads it.
  it('shows the load error and reloads with Try again', async () => {
    let lists = 0
    routes['GET /api/records/wellness_log'] = () => {
      lists += 1
      return lists === 1 ? json({ error: 'Server error' }, 500) : json([])
    }
    renderAt('/buddy/daily-check-in')

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(CHECK_IN_ERRORS.load)).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: DAILY_CHECK_IN_COPY.title })).not.toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('form', { name: DAILY_CHECK_IN_COPY.title })).toBeInTheDocument()
    expect(screen.queryByText(CHECK_IN_ERRORS.load)).not.toBeInTheDocument()
    expect(callsTo('GET /api/records/wellness_log')).toHaveLength(2)
  })
})

describe('Buddy landing', () => {
  beforeEach(() => {
    calls = []
    routes = {}
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchFake.mockClear()
  })

  // Requirement 1.6 and design "Buddy landing": real tool links, no fabricated replies or sample memory saves.
  it('links into the four tools and fabricates no reply or memory save', async () => {
    renderAt('/buddy')

    const tools = await screen.findByRole('region', { name: 'What would you like to do?' })
    expect(within(tools).getByRole('link', { name: /^Chat with Bunny/ })).toHaveAttribute('href', '/buddy/chat')
    expect(within(tools).getByRole('link', { name: /^Talk with Bunny/ })).toHaveAttribute('href', '/buddy/voice-assistant')
    expect(within(tools).getByRole('link', { name: /^Remember this/ })).toHaveAttribute('href', '/buddy/remember-this')
    expect(within(tools).getByRole('link', { name: /^Daily check-in/ })).toHaveAttribute('href', '/buddy/daily-check-in')

    // The mic only animates Bunny; toggling it sends nothing and invents nothing.
    const mic = screen.getByRole('button', { name: 'Activate voice memory' })
    fireEvent.click(mic)
    fireEvent.click(mic)
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(screen.queryByRole('textbox', { name: 'Message Bunny' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Confirm & save/ })).not.toBeInTheDocument()
    for (const fake of [/Got it! I'll keep that safe/, /Saved to your journal/, /Saved to tasks/, /Pending confirmation/, /\(sample\)/]) {
      expect(screen.queryByText(fake)).not.toBeInTheDocument()
    }
    expect(callsTo('POST /api/records/memory')).toHaveLength(0)
    expect(calls.filter((c) => /^(POST|PUT) \/api\/(records|ai)\//.test(c.key))).toEqual([])
    expect(within(screen.getByRole('region', { name: 'Modules' })).getByRole('link', { name: /^Character Customization\b/ })).toHaveAttribute(
      'href',
      '/buddy/character-customization',
    )
  })
})
