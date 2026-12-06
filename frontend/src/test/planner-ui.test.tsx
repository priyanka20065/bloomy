/** Weekly Planner interactions: focus and block CRUD on the one planner_note, read-only references, quick-add retry, empty days. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { PLANNER_REF_ROUTES } from '../components/planner/DaySection'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { PLANNER_ERRORS } from '../lib/hooks/usePlanner'
import { PLANNER_EMPTY_DAY, PLANNER_FOCUS_LABEL, PLANNER_FOCUS_SAVE } from '../lib/plannerCopy'
import { PLANNER_ANNOUNCEMENTS, PLANNER_PAGE_COPY } from '../pages/WeeklyPlanner'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
/** Wednesday 5 March 2025, local time: the shown week runs Monday 3 to Sunday 9 March. */
const NOW = new Date(2025, 2, 5, 10, 0, 0)
const WEEK = '2025-03-03'

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

type Handler = (init?: RequestInit) => Response | Promise<Response>
interface Call {
  key: string
  body: unknown
}
interface NoteWrite {
  clientId?: string
  date: string
  data: { focus?: string; blocks: { date: string; text: string; done: boolean }[] }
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
const writes = () => calls.filter((c) => !c.key.startsWith('GET '))
const noteWrites = () => writes().filter((c) => c.key.includes('/planner_note')).map((c) => c.body as NoteWrite)
const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body)) as NoteWrite & { clientId: string }
const view = (type: string, id: string, date: string, data: unknown) => ({
  id, type, clientId: `c-${id}`, date, data, createdAt: '2025-03-01T10:00:00Z', updatedAt: '2025-03-01T10:00:00Z',
})

/** A one-record planner_note store: POST creates `pn1` (echoing the body), PUT replaces its data. */
let stored: ReturnType<typeof view> | null = null
const createNote: Handler = (init) => {
  const b = bodyOf(init)
  stored = { ...view('planner_note', 'pn1', b.date, b.data), clientId: b.clientId }
  return json(stored)
}
const createTask: Handler = (init) => {
  const b = bodyOf(init)
  return json({ ...view('task', 'new-task', b.date, b.data), clientId: b.clientId })
}
/** Fails the first request with a server error, then delegates to `ok`. */
const failOnce = (ok: Handler): Handler => {
  let n = 0
  return (init) => (++n === 1 ? json({ error: 'Server error' }, 500) : ok(init))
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
const focusField = () => screen.getByLabelText(PLANNER_FOCUS_LABEL)
/** The planner's own polite region, scoped to the page so the layout's Offline_Banner region is skipped. */
const liveRegion = () =>
  within(screen.getByRole('region', { name: 'Weekly Planner' }))
    .getAllByRole('status')
    .find((el) => el.getAttribute('aria-live') === 'polite')!

describe('Weekly Planner interactions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    stored = null
    calls = []
    routes = {
      'GET /api/records/planner_note': () => json(stored ? [stored] : []),
      'POST /api/records/planner_note': createNote,
      'PUT /api/records/planner_note/pn1': (init) => {
        const b = bodyOf(init)
        stored = { ...stored!, date: b.date, data: b.data }
        return json(stored)
      },
      'POST /api/records/task': createTask,
    }
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    fetchFake.mockClear()
  })

  // Requirement 10.4: the first save creates the week's note by clientId, the next one updates it; no user text announced.
  it('saves the weekly focus with POST, then edits it with PUT', async () => {
    renderPlanner()
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)

    fireEvent.change(focusField(), { target: { value: '  Rest more  ' } })
    fireEvent.click(screen.getByRole('button', { name: PLANNER_FOCUS_SAVE }))
    await waitFor(() => expect(liveRegion()).toHaveTextContent(PLANNER_ANNOUNCEMENTS.focus))
    expect(callsTo('POST /api/records/planner_note').map((c) => c.body)).toEqual([
      { clientId: `planner-${WEEK}`, date: WEEK, data: { focus: 'Rest more', blocks: [] } },
    ])
    expect(liveRegion().textContent).toBe(PLANNER_ANNOUNCEMENTS.focus)
    expect(focusField()).toHaveValue('Rest more')

    fireEvent.change(focusField(), { target: { value: 'Rest and walk' } })
    fireEvent.click(screen.getByRole('button', { name: PLANNER_FOCUS_SAVE }))
    await waitFor(() => expect(callsTo('PUT /api/records/planner_note/pn1')).toHaveLength(1))
    expect(callsTo('PUT /api/records/planner_note/pn1')[0].body).toEqual({ date: WEEK, data: { focus: 'Rest and walk', blocks: [] } })
    await waitFor(() => expect(liveRegion()).toHaveTextContent(PLANNER_ANNOUNCEMENTS.focus))
    expect(liveRegion().textContent).not.toMatch(/Rest/)
    expect(callsTo('POST /api/records/planner_note')).toHaveLength(1)
  })

  // Requirement 10.5: add, complete, edit, and remove a day block, each saved on the single planner_note.
  it('adds, completes, edits, and removes a block through the one planner note', async () => {
    stored = { ...view('planner_note', 'pn1', WEEK, { focus: 'Calm week', blocks: [] }), clientId: `planner-${WEEK}` }
    renderPlanner()
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)
    const thursday = () => day(/^Thursday 6 Mar/)

    fireEvent.change(within(thursday()).getByLabelText('Add a plan for Thursday 6 Mar'), { target: { value: ' Buy flowers ' } })
    fireEvent.click(within(thursday()).getByRole('button', { name: 'Add plan' }))
    const box = await within(thursday()).findByRole('checkbox', { name: /Buy flowers/ })
    expect(box).not.toBeChecked()

    fireEvent.click(box)
    await waitFor(() => expect(within(thursday()).getByRole('checkbox', { name: /Buy flowers/ })).toBeChecked())

    fireEvent.click(within(thursday()).getByRole('button', { name: 'Edit plan: Buy flowers' }))
    fireEvent.change(within(thursday()).getByLabelText('Plan text'), { target: { value: 'Buy tulips' } })
    fireEvent.click(within(thursday()).getByRole('button', { name: 'Save' }))
    await within(thursday()).findByRole('checkbox', { name: /Buy tulips/ })

    fireEvent.click(within(thursday()).getByRole('button', { name: 'Remove plan: Buy tulips' }))
    expect(await within(thursday()).findByText(PLANNER_EMPTY_DAY)).toBeInTheDocument()
    await waitFor(() => expect(liveRegion()).toHaveTextContent(PLANNER_ANNOUNCEMENTS.removed))

    const block = (text: string, done: boolean) => ({ date: '2025-03-06', text, done })
    expect(writes().map((c) => c.key)).toEqual(Array(4).fill('PUT /api/records/planner_note/pn1'))
    expect(noteWrites().map((b) => b.data)).toEqual([
      { focus: 'Calm week', blocks: [block('Buy flowers', false)] },
      { focus: 'Calm week', blocks: [block('Buy flowers', true)] },
      { focus: 'Calm week', blocks: [block('Buy tulips', true)] },
      { focus: 'Calm week', blocks: [] },
    ])
    expect(noteWrites().every((b) => b.date === WEEK)).toBe(true)
  })

  // Requirements 9.6, 9.7: references are only read; planner_note writes never copy a reference id or title.
  it('keeps references read-only and out of planner note data', async () => {
    routes['GET /api/records/task'] = () => json([view('task', 'ref-task-1', '2025-03-04', { title: 'Seed task title' })])
    routes['GET /api/records/appointment'] = () => json([view('appointment', 'ref-appt-1', '2025-03-05', { doctor: 'Dr Seedwell' })])
    routes['GET /api/records/habit'] = () => json([view('habit', 'ref-habit-1', '2025-03-01', { name: 'Seed stretch', plant: 'tulip' })])
    routes['GET /api/records/habit_log'] = () => json([view('habit_log', 'ref-log-1', '2025-03-04', { habitId: 'ref-habit-1', count: 1 })])
    routes['GET /api/records/note'] = () => json([view('note', 'ref-note-1', '2025-03-07', { title: 'Seed note title' })])
    renderPlanner()
    const wednesday = () => day(/^Wednesday 5 Mar/)
    await screen.findByRole('link', { name: /Dr Seedwell/ })
    expect(within(wednesday()).getByRole('link', { name: /Dr Seedwell/ })).toBeInTheDocument()

    fireEvent.change(within(wednesday()).getByLabelText('Add a task for Wednesday 5 Mar'), { target: { value: 'Fresh task' } })
    fireEvent.click(within(wednesday()).getByRole('button', { name: 'Add task' }))
    await within(wednesday()).findByRole('link', { name: /Fresh task/ })

    fireEvent.change(within(wednesday()).getByLabelText('Add a plan for Wednesday 5 Mar'), { target: { value: 'Pack bag' } })
    fireEvent.click(within(wednesday()).getByRole('button', { name: 'Add plan' }))
    await within(wednesday()).findByRole('checkbox', { name: /Pack bag/ })

    fireEvent.change(focusField(), { target: { value: 'Steady' } })
    fireEvent.click(screen.getByRole('button', { name: PLANNER_FOCUS_SAVE }))
    await waitFor(() => expect(liveRegion()).toHaveTextContent(PLANNER_ANNOUNCEMENTS.focus))

    expect(writes().map((c) => c.key)).toEqual([
      'POST /api/records/task',
      'POST /api/records/planner_note',
      'PUT /api/records/planner_note/pn1',
    ])
    const seeded = ['ref-task-1', 'ref-appt-1', 'ref-habit-1', 'ref-log-1', 'ref-note-1', 'Seed task title', 'Dr Seedwell', 'Seed stretch', 'Seed note title', 'new-task', 'Fresh task']
    for (const body of noteWrites()) {
      const text = JSON.stringify(body)
      for (const s of seeded) expect(text).not.toContain(s)
    }
    expect(noteWrites().at(-1)!.data).toEqual({ focus: 'Steady', blocks: [{ date: '2025-03-05', text: 'Pack bag', done: false }] })
  })

  // Requirement 10.6: a failed quick-add shows an action error; Try again re-sends the same clientId, so one task results.
  it('retries a failed quick-add with the same clientId', async () => {
    routes['POST /api/records/task'] = failOnce(createTask)
    renderPlanner()
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)
    const friday = () => day(/^Friday 7 Mar/)

    fireEvent.change(within(friday()).getByLabelText('Add a task for Friday 7 Mar'), { target: { value: 'Call mum' } })
    fireEvent.click(within(friday()).getByRole('button', { name: 'Add task' }))
    expect(await screen.findByText(PLANNER_ERRORS.quickAdd)).toBeInTheDocument()
    expect(within(friday()).getByLabelText('Add a task for Friday 7 Mar')).toHaveValue('Call mum')

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await within(friday()).findByRole('link', { name: /Call mum/ })).toHaveAttribute('href', PLANNER_REF_ROUTES.task)
    await waitFor(() => expect(screen.queryByText(PLANNER_ERRORS.quickAdd)).not.toBeInTheDocument())

    const posts = callsTo('POST /api/records/task').map((c) => c.body as { clientId: string; date: string; data: { title: string } })
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(posts[0])
    expect(posts[0].date).toBe('2025-03-07')
    expect(posts[0].data.title).toBe('Call mum')
    expect(writes()).toHaveLength(2)
  })

  // Requirements 10.8, 9.9: days with nothing show the empty text; a day with only a due habit shows the habit instead.
  it('shows the empty day text only on days without references or blocks', async () => {
    // days: [2] is Tuesday (0 = Sunday), so the habit is due only on Tuesday 4 March.
    routes['GET /api/records/habit'] = () => json([view('habit', 'h1', '2025-03-01', { name: 'Evening walk', plant: 'tulip', days: [2] })])
    routes['GET /api/records/task'] = () => json([view('task', 't1', '2025-03-06', { title: 'Buy seeds' })])
    renderPlanner()

    const tuesday = await screen.findByRole('region', { name: /^Tuesday 4 Mar/ })
    expect(await within(tuesday).findByRole('link', { name: /Evening walk/ })).toHaveAttribute('href', PLANNER_REF_ROUTES.habit)
    expect(within(tuesday).queryByText(PLANNER_EMPTY_DAY)).not.toBeInTheDocument()
    expect(within(day(/^Thursday 6 Mar/)).queryByText(PLANNER_EMPTY_DAY)).not.toBeInTheDocument()
    for (const label of [/^Monday 3 Mar/, /^Wednesday 5 Mar/, /^Friday 7 Mar/, /^Saturday 8 Mar/, /^Sunday 9 Mar/]) {
      expect(within(day(label)).getByText(PLANNER_EMPTY_DAY)).toBeInTheDocument()
      expect(within(day(label)).queryByRole('link', { name: /Evening walk/ })).not.toBeInTheDocument()
    }
    expect(screen.getAllByText(PLANNER_EMPTY_DAY)).toHaveLength(5)
    expect(screen.queryByText(PLANNER_PAGE_COPY.emptyWeek)).not.toBeInTheDocument()
  })

  // Requirement 10.4: a failed note save keeps the typed focus and offers Try again, which saves it.
  it('keeps the typed focus after a failed save and saves it on Try again', async () => {
    routes['POST /api/records/planner_note'] = failOnce(createNote)
    renderPlanner()
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)

    fireEvent.change(focusField(), { target: { value: 'Sleep early' } })
    fireEvent.click(screen.getByRole('button', { name: PLANNER_FOCUS_SAVE }))
    expect(await screen.findByText(PLANNER_ERRORS.save)).toBeInTheDocument()
    expect(focusField()).toHaveValue('Sleep early')
    expect(liveRegion().textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(liveRegion()).toHaveTextContent(PLANNER_ANNOUNCEMENTS.retried))
    expect(screen.queryByText(PLANNER_ERRORS.save)).not.toBeInTheDocument()
    expect(focusField()).toHaveValue('Sleep early')
    const posts = callsTo('POST /api/records/planner_note').map((c) => c.body)
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(posts[0])
    expect(posts[0]).toEqual({ clientId: `planner-${WEEK}`, date: WEEK, data: { focus: 'Sleep early', blocks: [] } })
  })
})
