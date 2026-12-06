import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { SleepTracker } from '../pages/SleepTracker'

const TODAY = todayISO()
const rel = (n: number) => toISO(addDays(parseISO(TODAY), n))
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { date: string; data: Record<string, unknown> }
const night = (bed: string, wake: string, durationMin: number, extra: Record<string, unknown> = {}) => ({ bedTime: bed, wakeTime: wake, durationMin, ...extra })

function fakeApi(opts: { seed?: Seed[]; down?: boolean } = {}) {
  const calls: Call[] = []
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ type: 'sleep_log', ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (opts.down && url.includes('/records/')) throw new TypeError('Failed to fetch')
    if (url.startsWith('/api/me')) {
      if (method === 'PATCH') return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, ...body } })
      return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } })
    }
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id] = m
    if (method === 'GET') return json(store.filter((r) => r.type === type))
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
            <SleepTracker />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}
const writes = (calls: Call[], method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes('/records/sleep_log') && (!method || c.method === method))
const times = (bed: string, wake: string) => {
  fireEvent.change(screen.getByLabelText('Bedtime', { selector: '#log-sleep input' }), { target: { value: bed } })
  fireEvent.change(screen.getByLabelText('Wake time'), { target: { value: wake } })
}
const form = () => screen.getByRole('form', { name: 'Log sleep' })
const ready = async () => { await screen.findByRole('button', { name: /Save night|Update night/ }) }

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('Sleep page', () => {
  it('shows the sleeping bunny and a gentle prompt without data', async () => {
    fakeApi()
    mount()
    await ready()
    expect(screen.getAllByRole('img').some((i) => /sleepy/i.test(i.getAttribute('aria-label') ?? ''))).toBe(true)
    expect(await screen.findByText('Sweet dreams')).toBeInTheDocument()
    expect(await screen.findByText('No nights yet')).toBeInTheDocument()
    expect(screen.getAllByText(/Log a few more nights to see patterns/).length).toBeGreaterThan(0)
  })
  it('computes duration live across midnight, saves with POST then PUT', async () => {
    const api = fakeApi()
    mount()
    await ready()
    times('23:30', '07:00')
    expect(within(form()).getByText('7 h 30 min')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Sleep quality: 3' }))
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Morning energy: 4' }))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save night' }))
    await waitFor(() => expect(writes(api.calls, 'POST')).toHaveLength(1))
    const post = writes(api.calls, 'POST')[0].body
    expect(post.clientId).toBe(`sleep-${TODAY}`)
    expect(post.date).toBe(TODAY)
    expect(post.data).toMatchObject({ bedTime: '23:30', wakeTime: '07:00', durationMin: 450, quality: 3, morningEnergy: 4 })
    expect(await screen.findByText(/Saved the night of/)).toBeInTheDocument()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Update night' }))
    await waitFor(() => expect(writes(api.calls, 'PUT')).toHaveLength(1))
    expect(writes(api.calls, 'PUT')[0].body.data.durationMin).toBe(450)
  })
  it('rejects bedtime equal to wake time and sends nothing', async () => {
    const api = fakeApi()
    mount()
    await ready()
    times('07:00', '07:00')
    expect(within(form()).getAllByText(/cannot be the same/).length).toBeGreaterThan(0)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save night' }))
    expect(await within(form()).findByRole('alert')).toHaveTextContent(/cannot be the same/)
    expect(writes(api.calls)).toHaveLength(0)
  })
  it.each([
    [4, 'happy'],
    [2, 'sleepy'],
  ])('quality %i reacts %s', async (q, state) => {
    fakeApi()
    const { react } = mount()
    await ready()
    times('22:30', '06:30')
    await userEvent.setup().click(screen.getByRole('radio', { name: `Sleep quality: ${q}` }))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save night' }))
    await waitFor(() => expect(react).toHaveBeenCalledWith(state, expect.anything()))
  })
  it('saves the goal and the reminder to the profile', async () => {
    const api = fakeApi()
    mount()
    await ready()
    const user = userEvent.setup()
    const goal = screen.getByRole('form', { name: 'Sleep goal' })
    await user.clear(within(goal).getByLabelText('Goal hours'))
    await user.type(within(goal).getByLabelText('Goal hours'), '7')
    await user.clear(within(goal).getByLabelText('Goal minutes'))
    await user.type(within(goal).getByLabelText('Goal minutes'), '30')
    await user.click(within(goal).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH' && c.body.sleepGoalMin === 450)).toBe(true))
    const rem = screen.getByRole('form', { name: 'Bedtime reminder' })
    await user.click(within(rem).getByRole('switch'))
    fireEvent.change(within(rem).getByLabelText('Bedtime'), { target: { value: '22:15' } })
    fireEvent.change(within(rem).getByLabelText(/minutes before/), { target: { value: '45' } })
    await user.click(within(rem).getByRole('button', { name: 'Save reminder' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH' && JSON.stringify(c.body.bedtimeReminder) === JSON.stringify({ enabled: true, time: '22:15', minutesBefore: 45 }))).toBe(true))
    expect(screen.getByText(/while the app is open once you turn on reminders in Reminders settings/)).toBeInTheDocument()
  })
  it('loads a past night into the form from history', async () => {
    fakeApi({ seed: [{ date: rel(-2), data: night('23:00', '06:30', 450, { quality: 5 }) }, { date: rel(-1), data: night('00:30', '08:00', 450) }] })
    mount()
    const edit = await screen.findAllByRole('button', { name: /^Edit night of/ })
    await userEvent.setup().click(edit[edit.length - 1])
    await waitFor(() => expect(screen.getByLabelText('Wake time')).toHaveValue('06:30'))
    expect(screen.getByLabelText('Morning you woke up')).toHaveValue(rel(-2))
    expect(screen.getByRole('button', { name: 'Update night' })).toBeInTheDocument()
  })
  it('renders trends and insights from seeded nights', async () => {
    const seed = [0, 1, 2, 3, 4, 5].map((i) => ({ date: rel(-i), data: night('23:00', '07:00', 480, { quality: 4 }) }))
    fakeApi({ seed })
    mount()
    expect(await screen.findByText('Average sleep')).toBeInTheDocument()
    expect(screen.getByText('±0 min')).toBeInTheDocument()
    expect(screen.getByText('6 of 6 nights')).toBeInTheDocument()
    expect(screen.getByText(/reached your sleep goal on 6 of 6/)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('radio', { name: '30 days' }))
    expect(screen.getByText('6 of 6 nights')).toBeInTheDocument()
    expect(screen.getByRole('figure', { name: /Sleep duration, last 14 nights/ })).toBeInTheDocument()
  })
  it('shows an error with retry when the backend is down', async () => {
    const api = fakeApi({ down: true })
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load your sleep/)
    const before = api.calls.length
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(api.calls.length).toBeGreaterThan(before))
  })
})

