/** /life/weekly-planner page composition: default week, navigation, references, quick-add, and a partial list failure. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { PLANNER_REF_ROUTES } from '../components/planner/DaySection'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { PLANNER_TODAY, plannerWeekLabel } from '../lib/plannerCopy'
import { PLANNER_ANNOUNCEMENTS, PLANNER_PAGE_COPY } from '../pages/WeeklyPlanner'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
/** Wednesday 5 March 2025, local time: the shown week runs Monday 3 to Sunday 9 March. */
const NOW = new Date(2025, 2, 5, 10, 0, 0)

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

type Handler = (init?: RequestInit) => Response | Promise<Response>
interface Call {
  key: string
  query: URLSearchParams
  body: unknown
}

let routes: Record<string, Handler> = {}
let calls: Call[] = []

const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = requestUrl(input)
  if (url.startsWith('/api/me')) return json(user)
  const [path, qs = ''] = url.split('?')
  const key = `${init?.method ?? 'GET'} ${path}`
  calls.push({ key, query: new URLSearchParams(qs), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
  const handler = routes[key]
  return handler ? handler(init) : json([])
})

const callsTo = (key: string) => calls.filter((c) => c.key === key)
const ranges = (type: string) => callsTo(`GET /api/records/${type}`).map((c) => `${c.query.get('from')}..${c.query.get('to')}`)
const view = (type: string, id: string, date: string, data: unknown) => ({
  id, type, clientId: `c-${id}`, date, data, createdAt: '2025-03-01T10:00:00Z', updatedAt: '2025-03-01T10:00:00Z',
})

/** Echoes a created task back as a RecordView, as the Record API does. */
const createTask: Handler = (init) => {
  const body = JSON.parse(String(init?.body)) as { clientId: string; date: string; data: unknown }
  return json({ ...view('task', 'new-task', body.date, body.data), clientId: body.clientId })
}

function renderPlanner() {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: '/life/weekly-planner' } }]}>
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

const day = (label: RegExp) => screen.getByRole('region', { name: label })
const dayHeadings = () => screen.getAllByRole('heading', { level: 3 })

describe('Weekly Planner page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    routes = { 'POST /api/records/task': createTask }
    calls = []
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    fetchFake.mockClear()
  })

  // Requirements 10.1, 10.2, 10.9, 16.3: loading, then the week containing today with seven days and the Today marker.
  it('defaults to the week containing today and marks today', async () => {
    let open!: () => void
    const opened = new Promise<void>((resolve) => (open = resolve))
    routes['GET /api/records/planner_note'] = async () => {
      await opened
      return json([])
    }
    renderPlanner()

    expect(await screen.findByRole('status', { name: PLANNER_PAGE_COPY.loading })).toBeInTheDocument()
    open()
    expect(await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: PLANNER_PAGE_COPY.loading })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Weekly Planner' })).toBeInTheDocument()
    expect(screen.getByText(plannerWeekLabel('2025-03-03'))).toBeInTheDocument()
    expect(dayHeadings()).toHaveLength(7)
    const today = day(/^Wednesday 5 Mar/)
    expect(today).toHaveAttribute('aria-current', 'date')
    expect(within(today).getByText(PLANNER_TODAY)).toBeInTheDocument()
    expect(ranges('planner_note')).toEqual(['2025-03-03..2025-03-03'])
    for (const type of ['task', 'appointment', 'habit_log', 'note']) expect(ranges(type)).toEqual(['2025-03-03..2025-03-09'])
    expect(screen.getByRole('button', { name: 'This week' })).toBeDisabled()
  })

  // Requirement 10.3: next and previous week re-request every dated list for the new week.
  it('moves to the next and previous week and re-requests the lists', async () => {
    renderPlanner()
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)

    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    expect(await screen.findByText(plannerWeekLabel('2025-03-10'))).toBeInTheDocument()
    await waitFor(() => expect(ranges('task')).toContain('2025-03-10..2025-03-16'))
    expect(ranges('planner_note')).toContain('2025-03-10..2025-03-10')
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)
    expect(screen.queryByText(PLANNER_TODAY)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(await screen.findByText(plannerWeekLabel('2025-02-24'))).toBeInTheDocument()
    await waitFor(() => expect(ranges('appointment')).toContain('2025-02-24..2025-03-02'))

    fireEvent.click(screen.getByRole('button', { name: 'This week' }))
    expect(await screen.findByText(plannerWeekLabel('2025-03-03'))).toBeInTheDocument()
    expect(await screen.findByText(PLANNER_TODAY)).toBeInTheDocument()
    // Several sequential week changes; slow under parallel suite load.
  }, 20_000)

  // Requirements 9.8, 9.9: a task and an appointment show on their own days as links to their owning features.
  it('shows references on their days as links', async () => {
    routes['GET /api/records/task'] = () => json([view('task', 't1', '2025-03-06', { title: 'Buy seeds' })])
    routes['GET /api/records/appointment'] = () => json([view('appointment', 'a1', '2025-03-07', { doctor: 'Dr Rivera', time: '09:30' })])
    renderPlanner()

    const thursday = await screen.findByRole('region', { name: /^Thursday 6 Mar/ })
    expect(within(thursday).getByRole('link', { name: /Buy seeds/ })).toHaveAttribute('href', PLANNER_REF_ROUTES.task)
    expect(within(day(/^Friday 7 Mar/)).getByRole('link', { name: /Dr Rivera/ })).toHaveAttribute('href', PLANNER_REF_ROUTES.appointment)
    expect(within(day(/^Wednesday 5 Mar/)).queryAllByRole('link')).toHaveLength(0)
    expect(screen.queryByText(PLANNER_PAGE_COPY.emptyWeek)).not.toBeInTheDocument()
  })

  // Requirements 9.7, 10.6: quick-add creates a real task due that day and writes no planner copy.
  it('quick-adds a task for the chosen day without a reference write', async () => {
    renderPlanner()
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)

    const thursday = day(/^Thursday 6 Mar/)
    fireEvent.change(within(thursday).getByLabelText('Add a task for Thursday 6 Mar'), { target: { value: '  Water plants ' } })
    fireEvent.click(within(thursday).getByRole('button', { name: 'Add task' }))

    await waitFor(() => expect(callsTo('POST /api/records/task')).toHaveLength(1))
    const body = callsTo('POST /api/records/task')[0].body as { date: string; data: { title: string } }
    expect(body.date).toBe('2025-03-06')
    expect(body.data.title).toBe('Water plants')
    expect(await within(day(/^Thursday 6 Mar/)).findByRole('link', { name: /Water plants/ })).toHaveAttribute('href', PLANNER_REF_ROUTES.task)
    expect(await screen.findByText(PLANNER_ANNOUNCEMENTS.task)).toBeInTheDocument()
    expect(calls.filter((c) => c.key.startsWith('POST') || c.key.startsWith('PUT')).map((c) => c.key)).toEqual(['POST /api/records/task'])
  })

  // Requirements 16.3, 16.9: one failed list shows a quiet notice over the loaded days, and Try again reloads.
  it('shows a partial notice when one list fails and reloads with Try again', async () => {
    let habitLists = 0
    routes['GET /api/records/habit'] = () => {
      habitLists += 1
      return habitLists === 1 ? json({ error: 'Server error' }, 500) : json([])
    }
    renderPlanner()

    expect(await screen.findByText(PLANNER_PAGE_COPY.partial)).toBeInTheDocument()
    expect(dayHeadings()).toHaveLength(7)
    expect(screen.queryByText(PLANNER_PAGE_COPY.loadError)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)).toBeInTheDocument()
    expect(screen.queryByText(PLANNER_PAGE_COPY.partial)).not.toBeInTheDocument()
    expect(callsTo('GET /api/records/habit')).toHaveLength(2)
  })
})
