import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { YourDay } from '../components/home/DayCards'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'

const TODAY = todayISO()
const plus = (n: number) => toISO(addDays(parseISO(TODAY), n))

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = Record<string, { id: string; date: string | null; data: Record<string, unknown> }[]>

function fakeApi(seed: Seed = {}, fail = false) {
  const calls: Call[] = []
  const store: Rec[] = Object.entries(seed).flatMap(([type, list]) => list.map((r) => ({ ...r, type, clientId: null, createdAt: '2025-01-01', updatedAt: '' })))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ method, url, body })
      if (fail) return json({ error: 'down' }, 500)
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
      if (!m) return json({ error: 'nope' }, 404)
      const [, type, id] = m
      if (method === 'GET') return json(store.filter((r) => r.type === type))
      if (method === 'PUT') {
        const r = store.find((x) => x.id === id)!
        r.data = body.data
        r.date = body.date ?? null
        return json(r)
      }
      const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
      store.push(rec)
      return json(rec)
    }),
  )
  return calls
}

function renderDay() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <YourDay />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return screen.getByRole('region', { name: 'Your day' })
}

const writes = (calls: Call[], type: string, method: string) => calls.filter((c) => c.method === method && c.url.includes(`/records/${type}`))
afterEach(() => vi.unstubAllGlobals())

describe('Home "Your day"', () => {
  it('lists the overdue task before today\'s, caps at three and counts the rest', async () => {
    fakeApi({
      task: [
        { id: 't1', date: TODAY, data: { title: 'Today early', dueTime: '08:00' } },
        { id: 't2', date: plus(-2), data: { title: 'Overdue one' } },
        { id: 't3', date: TODAY, data: { title: 'Today late', dueTime: '18:00' } },
        { id: 't4', date: TODAY, data: { title: 'Today extra' } },
        { id: 't5', date: plus(4), data: { title: 'Later' } },
      ],
    })
    const day = renderDay()
    await within(day).findByText('Overdue one')
    const buttons = within(day).getAllByRole('button', { name: /^Complete / }).map((b) => b.getAttribute('aria-label'))
    expect(buttons).toEqual(['Complete Overdue one', 'Complete Today early', 'Complete Today late'])
    expect(within(day).getByText('+1 more')).toBeInTheDocument()
    expect(within(day).queryByText('Later')).toBeNull()
    expect(within(day).getByRole('link', { name: 'Open tasks' })).toHaveAttribute('href', '/life/tasks')
  })

  it('completes a task from Home with a PUT that sets done', async () => {
    const calls = fakeApi({ task: [{ id: 't1', date: TODAY, data: { title: 'Call mum' } }] })
    const day = renderDay()
    await userEvent.click(await within(day).findByRole('button', { name: 'Complete Call mum' }))
    await waitFor(() => expect(writes(calls, 'task', 'PUT')).toHaveLength(1))
    const put = writes(calls, 'task', 'PUT')[0]
    expect(put.url).toContain('/records/task/t1')
    expect(put.body.data).toMatchObject({ title: 'Call mum', done: true })
    await waitFor(() => expect(within(day).queryByRole('button', { name: 'Complete Call mum' })).toBeNull())
  })

  it('waters a habit with a habit_log POST using the day clientId', async () => {
    const calls = fakeApi({
      habit: [
        { id: 'h1', date: TODAY, data: { name: 'Stretch', plant: 'fern' } },
        { id: 'h2', date: TODAY, data: { name: 'Read', plant: 'fern' } },
      ],
      habit_log: [{ id: 'l2', date: TODAY, data: { habitId: 'h2', count: 1 } }],
    })
    const day = renderDay()
    expect(await within(day).findByText('1 of 2 watered')).toBeInTheDocument()
    expect(within(day).queryByRole('button', { name: 'Water Read' })).toBeNull()
    await userEvent.click(within(day).getByRole('button', { name: 'Water Stretch' }))
    await waitFor(() => expect(writes(calls, 'habit_log', 'POST')).toHaveLength(1))
    const post = writes(calls, 'habit_log', 'POST')[0].body
    expect(post.clientId).toBe(`habit-h1-${TODAY}`)
    expect(post.data).toMatchObject({ habitId: 'h1', count: 1 })
    expect(await within(day).findByText('2 of 2 watered')).toBeInTheDocument()
    expect(within(day).getByRole('link', { name: 'Open garden' })).toHaveAttribute('href', '/life/habit-garden')
  })

  it('shows the next appointment as a link', async () => {
    fakeApi({ appointment: [{ id: 'a1', date: plus(1), data: { doctor: 'Dr. Lee', kind: 'dentist', time: '09:30', hub: 'general' } }] })
    const day = renderDay()
    const link = await within(day).findByRole('link', { name: /Tomorrow at 09:30/ })
    expect(link).toHaveAttribute('href', '/life/appointments')
    expect(link).toHaveTextContent('With Dr. Lee')
    expect(link).toHaveTextContent('Dentist')
  })

  it('shows friendly empty states', async () => {
    fakeApi()
    const day = renderDay()
    expect(await within(day).findByText('Nothing due today.')).toBeInTheDocument()
    expect(within(day).getByRole('link', { name: 'Open tasks' })).toBeInTheDocument()
    expect(within(day).getByRole('link', { name: 'Plant your first habit' })).toHaveAttribute('href', '/life/habit-garden')
    expect(within(day).getByText('Nothing booked')).toBeInTheDocument()
    expect(within(day).queryByRole('button', { name: /^Complete / })).toBeNull()
  })

  it('shows a quiet fallback with Try again on every card when loading fails', async () => {
    fakeApi({}, true)
    const day = renderDay()
    await waitFor(() => expect(within(day).getAllByText('Could not load right now.')).toHaveLength(3))
    expect(within(day).getAllByRole('button', { name: 'Try again' })).toHaveLength(3)
  })
})
