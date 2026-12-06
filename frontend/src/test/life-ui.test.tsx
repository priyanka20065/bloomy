import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { Life } from '../pages/Life'

const TODAY = todayISO()
const plus = (n: number) => toISO(addDays(parseISO(TODAY), n))

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
type Seed = Record<string, { id: string; date: string | null; data: Record<string, unknown> }[]>

function fakeApi(seed: Seed = {}, fail = false) {
  const store: Rec[] = Object.entries(seed).flatMap(([type, list]) => list.map((r) => ({ ...r, type, clientId: null, createdAt: '2025-01-01', updatedAt: '' })))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (fail) return new Response(JSON.stringify({ error: 'down' }), { status: 500 })
      const m = /\/api\/records\/([a-z_]+)/.exec(url)
      if (!m || (init?.method ?? 'GET') !== 'GET') return new Response(JSON.stringify({ error: 'nope' }), { status: 404 })
      return new Response(JSON.stringify(store.filter((r) => r.type === m[1])), { status: 200 })
    }),
  )
}

function renderLife() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <Life />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const tile = (label: RegExp) => screen.getByRole('link', { name: label })
const DEFAULT_LINE = /Small steps count/
afterEach(() => vi.unstubAllGlobals())

describe('Life dashboard', () => {
  it('shows real counts, the next appointment and the links', async () => {
    fakeApi({
      task: [
        { id: 't1', date: TODAY, data: { title: 'A' } },
        { id: 't2', date: plus(-1), data: { title: 'B' } },
        { id: 't3', date: plus(5), data: { title: 'C' } },
        { id: 't4', date: TODAY, data: { title: 'D', done: true, doneOn: TODAY } },
      ],
      note: [
        { id: 'n1', date: null, data: { kind: 'text', title: 'One' } },
        { id: 'n2', date: null, data: { kind: 'text', title: 'Two' } },
        { id: 'n3', date: null, data: { kind: 'text', title: 'Old', archived: true } },
      ],
      habit: [
        { id: 'h1', date: TODAY, data: { name: 'Water', plant: 'fern' } },
        { id: 'h2', date: TODAY, data: { name: 'Stretch', plant: 'fern' } },
        { id: 'h3', date: TODAY, data: { name: 'Read', plant: 'fern' } },
      ],
      habit_log: [
        { id: 'l1', date: TODAY, data: { habitId: 'h1', count: 1 } },
        { id: 'l2', date: TODAY, data: { habitId: 'h2', count: 1 } },
      ],
      appointment: [{ id: 'a1', date: plus(3), data: { doctor: 'Dr. Lee', hub: 'general' } }],
    })
    renderLife()
    await waitFor(() => expect(tile(/Open tasks/)).toHaveTextContent('3'))
    expect(tile(/Open tasks/)).toHaveTextContent('2 due today')
    expect(tile(/Open tasks/)).toHaveAttribute('href', '/life/tasks')
    await waitFor(() => expect(tile(/Notes$/)).toHaveTextContent('2'))
    expect(tile(/Notes$/)).toHaveAttribute('href', '/life/notes')
    await waitFor(() => expect(tile(/Habits today/)).toHaveTextContent('2 of 3'))
    expect(tile(/Habits today/)).toHaveAttribute('href', '/life/habit-garden')
    const appt = tile(/Next appointment/)
    await waitFor(() => expect(appt).toHaveTextContent('In 3 days'))
    expect(appt).toHaveTextContent('With Dr. Lee')
    expect(appt).toHaveAttribute('href', '/life/appointments')
    expect(screen.queryByText('Sample overview')).toBeNull()
    // two tasks are due, so the bunny speaks about small steps
    expect(await screen.findByText('You have 2 small steps today. One at a time.')).toBeInTheDocument()
  })

  it('shows gentle empty states and the default bunny line', async () => {
    fakeApi()
    renderLife()
    await waitFor(() => expect(tile(/Habits today/)).toHaveTextContent('No habits yet'))
    expect(tile(/Open tasks/)).toHaveTextContent('Nothing due today')
    expect(tile(/Open tasks/)).toHaveTextContent('0')
    await waitFor(() => expect(tile(/Next appointment/)).toHaveTextContent('Nothing booked'))
    expect(tile(/Next appointment/)).toHaveTextContent('Add one')
    expect(screen.getByText(DEFAULT_LINE)).toBeInTheDocument()
  })

  it('celebrates when every habit due today is watered', async () => {
    fakeApi({
      habit: [{ id: 'h1', date: TODAY, data: { name: 'Water', plant: 'fern' } }],
      habit_log: [{ id: 'l1', date: TODAY, data: { habitId: 'h1', count: 1 } }],
      task: [{ id: 't1', date: TODAY, data: { title: 'A' } }],
    })
    renderLife()
    expect(await screen.findByText('Your whole garden is watered today!')).toBeInTheDocument()
    expect(screen.queryByText(/small step/)).toBeNull()
  })

  it('uses singular wording for one small step', async () => {
    fakeApi({ task: [{ id: 't1', date: plus(-2), data: { title: 'Late' } }] })
    renderLife()
    expect(await screen.findByText('You have 1 small step today. One at a time.')).toBeInTheDocument()
  })

  it('shows quiet notes instead of crashing when loading fails', async () => {
    fakeApi({}, true)
    renderLife()
    await waitFor(() => expect(screen.getAllByText('Could not load')).toHaveLength(4))
    for (const l of [/Open tasks/, /Notes$/, /Habits today/]) expect(within(tile(l)).getByText('\u2014')).toBeInTheDocument()
    expect(screen.getByText(DEFAULT_LINE)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Life|life/ })).toBeInTheDocument()
  })
})
