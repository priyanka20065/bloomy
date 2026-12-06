import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { ROUTINES } from '../data/routines'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { suggestRoutines } from '../lib/fitness'
import { Fitness } from '../pages/Fitness'

const TODAY = todayISO()
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

/** Stateful in-memory fake of the records API. */
function fakeApi(opts: { seed?: Seed[] } = {}) {
  const calls: Call[] = []
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, ...(body ?? {}) } })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id, qs] = m
    if (method === 'GET') {
      const q = new URLSearchParams(qs ?? '')
      const from = q.get('from') ?? '0000'
      const to = q.get('to') ?? '9999'
      return json(store.filter((r) => r.type === type && (!r.date || (r.date >= from && r.date <= to))))
    }
    if (method === 'DELETE') {
      store.splice(store.findIndex((r) => r.id === id), 1)
      return new Response(null, { status: 204 })
    }
    if (method === 'PUT') {
      const r = store.find((x) => x.id === id)!
      r.data = body.data
      r.date = body.date ?? r.date
      return json(r)
    }
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store }
}
function mount() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <Fitness />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}
const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))
const ready = () => screen.findByRole('button', { name: 'Save steps' })
const reactedWith = (react: ReturnType<typeof mount>['react'], state: string) => react.mock.calls.filter((c) => c[0] === state).length

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Fitness page', () => {
  it('saves steps: POST with clientId steps-<date>, then PUT on the next save', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    await userEvent.type(screen.getByLabelText('Steps today'), '5000')
    expect(screen.getByText('≈ 3.75 km (estimate)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save steps' }))
    await waitFor(() => expect(writes(calls, 'steps_log', 'POST')).toHaveLength(1))
    const post = writes(calls, 'steps_log', 'POST')[0].body
    expect(post).toMatchObject({ clientId: `steps-${TODAY}`, date: TODAY, data: { steps: 5000, source: 'manual' } })
    const input = screen.getByLabelText('Steps today')
    await userEvent.clear(input)
    await userEvent.type(input, '5200')
    await userEvent.click(screen.getByRole('button', { name: 'Save steps' }))
    await waitFor(() => expect(writes(calls, 'steps_log', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'steps_log', 'PUT')[0].body.data.steps).toBe(5200)
  })

  it('celebrates once when today crosses the steps goal', async () => {
    const { calls } = fakeApi()
    const { react } = mount()
    await ready()
    await userEvent.type(screen.getByLabelText('Steps today'), '8000')
    await userEvent.click(screen.getByRole('button', { name: 'Save steps' }))
    await waitFor(() => expect(reactedWith(react, 'celebrating')).toBe(1))
    const input = screen.getByLabelText('Steps today')
    await userEvent.clear(input)
    await userEvent.type(input, '9000')
    await userEvent.click(screen.getByRole('button', { name: 'Save steps' }))
    await waitFor(() => expect(writes(calls, 'steps_log', 'PUT')).toHaveLength(1))
    expect(reactedWith(react, 'celebrating')).toBe(1)
  })

  it('adds a workout with the exact payload and reacts: motivational, or excited at 30 min', async () => {
    const { calls } = fakeApi()
    const { react } = mount()
    await ready()
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'walking')
    await userEvent.type(screen.getByLabelText('Name'), 'Morning walk')
    await userEvent.type(screen.getByLabelText('Minutes'), '20')
    await userEvent.selectOptions(screen.getByLabelText('Intensity'), 'light')
    await userEvent.type(screen.getByLabelText('Distance in km (optional)'), '1.5')
    await userEvent.type(screen.getByLabelText('Notes (optional)'), 'felt good')
    await userEvent.click(screen.getByRole('button', { name: 'Add workout' }))
    await waitFor(() => expect(writes(calls, 'activity_log', 'POST')).toHaveLength(1))
    expect(writes(calls, 'activity_log', 'POST')[0].body).toEqual({
      clientId: expect.any(String),
      date: TODAY,
      data: { category: 'walking', name: 'Morning walk', durationMin: 20, intensity: 'light', distanceKm: 1.5, notes: 'felt good' },
    })
    await waitFor(() => expect(reactedWith(react, 'motivational')).toBe(1))
    await userEvent.type(screen.getByLabelText('Name'), 'Long walk')
    await userEvent.type(screen.getByLabelText('Minutes'), '45')
    await userEvent.click(screen.getByRole('button', { name: 'Add workout' }))
    await waitFor(() => expect(reactedWith(react, 'excited')).toBe(1))
  })

  it('edits a workout with PUT', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'activity_log', date: TODAY, data: { category: 'yoga', name: 'Evening flow', durationMin: 15 } }] })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Evening flow' }))
    const form = screen.getByRole('button', { name: 'Save changes' }).closest('form')!
    const mins = within(form).getByLabelText('Minutes')
    await userEvent.clear(mins)
    await userEvent.type(mins, '25')
    await userEvent.click(within(form).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes(calls, 'activity_log', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'activity_log', 'PUT')[0]).toMatchObject({ url: expect.stringContaining('/seed-0'), body: { date: TODAY, data: { category: 'yoga', name: 'Evening flow', durationMin: 25 } } })
  })

  it('deletes a workout only after confirming', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'activity_log', date: TODAY, data: { category: 'yoga', name: 'Evening flow', durationMin: 15 } }] })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Evening flow' }))
    expect(writes(calls, 'activity_log', 'DELETE')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete Evening flow' }))
    await waitFor(() => expect(writes(calls, 'activity_log', 'DELETE')).toHaveLength(1))
    expect(await screen.findByText('No workouts yet')).toBeInTheDocument()
  })

  it('rejects a 0-minute workout with an error and sends nothing', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    await userEvent.type(screen.getByLabelText('Name'), 'Stretch')
    await userEvent.type(screen.getByLabelText('Minutes'), '0')
    await userEvent.click(screen.getByRole('button', { name: 'Add workout' }))
    expect(await screen.findByText(/Minutes must be a whole number from 1 to 600/)).toBeInTheDocument()
    expect(writes(calls, 'activity_log')).toHaveLength(0)
  })

  it('low-energy toggle shows only gentle routines', async () => {
    fakeApi()
    mount()
    await ready()
    const sw = screen.getByRole('switch', { name: 'Low energy today?' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(screen.getAllByTestId('routine-card')).toHaveLength(suggestRoutines(false).length)
    await userEvent.click(sw)
    expect(screen.getAllByTestId('routine-card')).toHaveLength(suggestRoutines(true).length)
    expect(suggestRoutines(true).length).toBeLessThan(ROUTINES.length)
    expect(screen.getAllByText('Gentle')).toHaveLength(suggestRoutines(true).length)
  })

  it('turns low energy on automatically when today\'s mood is tired', async () => {
    fakeApi({ seed: [{ type: 'mood_log', date: TODAY, data: { mood: 'tired' } }] })
    mount()
    await ready()
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Low energy today?' })).toHaveAttribute('aria-checked', 'true'))
    expect(screen.getByText(/gentle routines only/)).toBeInTheDocument()
  })

  it('runs a guided session: steps advance, pause holds the clock, finish logs the routine', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    const routine = ROUTINES.find((r) => r.id === 'easy-stroll')!
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fireEvent.click(screen.getByRole('button', { name: `Start ${routine.title}` }))
    const dlg = screen.getByRole('dialog')
    expect(dlg).toHaveAttribute('aria-modal', 'true')
    expect(within(dlg).getByText(routine.steps[0])).toBeInTheDocument()
    expect(within(dlg).getByTestId('countdown')).toHaveTextContent('10:00')
    act(() => { vi.advanceTimersByTime(150_000) })
    expect(within(dlg).getByText(routine.steps[1])).toBeInTheDocument()
    expect(within(dlg).getByTestId('countdown')).toHaveTextContent('7:3')
    fireEvent.click(within(dlg).getByRole('button', { name: 'Pause' }))
    const held = within(dlg).getByTestId('countdown').textContent
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(within(dlg).getByTestId('countdown').textContent).toBe(held)
    fireEvent.click(within(dlg).getByRole('button', { name: 'Resume' }))
    fireEvent.click(within(dlg).getByRole('button', { name: 'Finish early' }))
    await waitFor(() => expect(writes(calls, 'activity_log', 'POST')).toHaveLength(1))
    expect(writes(calls, 'activity_log', 'POST')[0].body.data).toMatchObject({ category: 'walking', name: 'Easy stroll', durationMin: 3, intensity: 'light', routineId: 'easy-stroll', time: expect.stringMatching(/^\d\d:\d\d$/) })
    expect(await screen.findByText(/Session saved/)).toBeInTheDocument()
  })

  it('Escape closes the session without logging and focus returns to Start', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    const start = screen.getByRole('button', { name: 'Start Easy stroll' })
    start.focus()
    await userEvent.click(start)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(start).toHaveFocus()
    expect(writes(calls, 'activity_log')).toHaveLength(0)
  })

  it('saves goals with a PATCH carrying all three fields', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    const input = screen.getByLabelText(/Steps per day/)
    await userEvent.clear(input)
    await userEvent.type(input, '9000')
    await userEvent.click(screen.getByRole('button', { name: 'Save goals' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/me/profile'))).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ activityGoals: { stepsPerDay: 9000, activeMinPerWeek: 150, workoutsPerWeek: 3 } })
  })

  it('shows an error state with retry when the fetch fails, and never crashes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    mount()
    expect(await screen.findByText(/could not load your fitness data/)).toBeInTheDocument()
    fakeApi()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Save steps' })).toBeInTheDocument()
  })
})
