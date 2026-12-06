import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HabitGarden } from '../pages/HabitGarden'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, friendlyDate, parseISO, toISO, todayISO } from '../lib/dates'
import { habitLogClientId } from '../lib/habits'

const TODAY = todayISO()
const day = (o: number) => toISO(addDays(parseISO(TODAY), o))
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { id: string; type: string; date: string | null; data: Record<string, unknown>; clientId?: string }

function fakeApi(seed: Seed[] = []) {
  const calls: Call[] = []
  const flags = { fail: false }
  const store: Rec[] = seed.map((r, i) => ({ clientId: null, ...r, createdAt: `2025-01-0${(i % 9) + 1}T12:00:00Z`, updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ method, url, body })
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
      if (!m) return json({ error: 'nope' }, 404)
      if (flags.fail) return json({ error: 'down' }, 500)
      const [, type, id, qs] = m
      if (method === 'GET') {
        const q = new URLSearchParams(qs ?? '')
        const from = q.get('from') ?? '0000'
        const to = q.get('to') ?? '9999'
        return json(store.filter((r) => r.type === type && (q.has('from') || q.has('to') ? !!r.date && r.date >= from && r.date <= to : true)))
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
      const dup = body.clientId ? store.find((r) => r.type === type && r.clientId === body.clientId) : undefined
      if (dup) return json(dup)
      const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01T12:00:00Z', updatedAt: '' }
      store.push(rec)
      return json(rec)
    }),
  )
  return { calls, store, flags }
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
            <HabitGarden />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react, user: userEvent.setup() }
}

const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))
const habitSeed = (id: string, data: Record<string, unknown> = {}, date: string = day(-100)): Seed => ({ id, type: 'habit', date, data: { name: id, plant: 'tulip', ...data } })
const logSeed = (habitId: string, offset: number, count = 1): Seed => ({
  id: `log-${habitId}-${offset}`,
  type: 'habit_log',
  date: day(offset),
  clientId: habitLogClientId(habitId, day(offset)),
  data: { habitId, count },
})
const lbl = (offset: number, state: string) => `${friendlyDate(day(offset), TODAY)}: ${state}`
const dialog = () => screen.getByRole('dialog')
const garden = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}:`) })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Habit Garden page', () => {
  it('shows the empty garden with templates and a first-habit button', async () => {
    fakeApi()
    mount()
    expect(await screen.findByRole('button', { name: 'Plant your first habit' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Read 10 pages' })).toBeInTheDocument()
    expect(screen.getByText('Habit Garden')).toBeInTheDocument()
  })

  it('adds a habit through the form with the exact data and today as the date', async () => {
    const { calls } = fakeApi()
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Add a habit' }))
    const d = within(dialog())
    await user.type(d.getByLabelText('Name'), '  Sip water ')
    await user.click(d.getByRole('radio', { name: /Rose/ }))
    await user.click(d.getByRole('button', { name: 'Weekdays' }))
    await user.clear(d.getByLabelText('Daily goal'))
    await user.type(d.getByLabelText('Daily goal'), '3')
    await user.type(d.getByLabelText('Unit'), 'glasses')
    await user.click(d.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes(calls, 'habit', 'POST')).toHaveLength(1))
    expect(writes(calls, 'habit', 'POST')[0].body).toMatchObject({ date: TODAY, data: { name: 'Sip water', plant: 'rose', days: [1, 2, 3, 4, 5], target: 3, unit: 'glasses' } })
    expect(writes(calls, 'habit', 'POST')[0].body.data).toEqual({ name: 'Sip water', plant: 'rose', days: [1, 2, 3, 4, 5], target: 3, unit: 'glasses' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await garden('Sip water')).toBeInTheDocument()
  })

  it('a template prefills the form', async () => {
    fakeApi()
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Add a habit' }))
    const d = within(dialog())
    await user.click(d.getByRole('button', { name: 'Drink water' }))
    expect(d.getByLabelText('Name')).toHaveValue('Drink water')
    expect(d.getByLabelText('Daily goal')).toHaveValue(8)
    expect(d.getByLabelText('Unit')).toHaveValue('glasses')
    expect(d.getByRole('radio', { name: /Tulip/ })).toBeChecked()
    expect(d.getByText('Your reminder time is saved now. Bloomly can remind you at this time while the app is open once you turn on habit reminders in Reminders settings (account menu).')).toBeInTheDocument()
  })

  it('a blank name shows an inline error and sends nothing; Escape closes', async () => {
    const { calls } = fakeApi()
    const { user } = mount()
    const opener = await screen.findByRole('button', { name: 'Add a habit' })
    await user.click(opener)
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }))
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('Give your habit a name')
    expect(writes(calls, 'habit')).toHaveLength(0)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('waters a once-a-day habit and undoes it', async () => {
    const { calls } = fakeApi([habitSeed('Walk'), habitSeed('Read')])
    const { user } = mount()
    const btn = await screen.findByRole('button', { name: 'Water Walk' })
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('0 of 2 watered today')).toBeInTheDocument()
    await user.click(btn)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Water Walk' })).toHaveAttribute('aria-pressed', 'true'))
    const post = writes(calls, 'habit_log', 'POST')
    expect(post).toHaveLength(1)
    expect(post[0].body).toMatchObject({ clientId: `habit-Walk-${TODAY}`, date: TODAY, data: { habitId: 'Walk', count: 1 } })
    expect(screen.getByText('1 of 2 watered today')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Water Walk' }))
    await waitFor(() => expect(writes(calls, 'habit_log', 'DELETE')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Water Walk' })).toHaveAttribute('aria-pressed', 'false'))
  })

  it('a goal of 3 uses a stepper: POST count 1, then PUT count 2', async () => {
    const { calls } = fakeApi([habitSeed('Sip', { target: 3, unit: 'glasses' })])
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Add one to Sip' }))
    await screen.findByText('1 of 3 glasses')
    expect(writes(calls, 'habit_log', 'POST')[0].body.data).toMatchObject({ habitId: 'Sip', count: 1 })
    await user.click(screen.getByRole('button', { name: 'Add one to Sip' }))
    await screen.findByText('2 of 3 glasses')
    expect(writes(calls, 'habit_log', 'PUT')[0].body.data).toMatchObject({ count: 2 })
    await user.click(screen.getByRole('button', { name: 'Remove one from Sip' }))
    await screen.findByText('1 of 3 glasses')
  })

  it('celebrates when the last due habit is watered', async () => {
    const { react, user } = (fakeApi([habitSeed('Walk'), habitSeed('Read')]), mount())
    await user.click(await screen.findByRole('button', { name: 'Water Walk' }))
    await waitFor(() => expect(screen.getByText('1 of 2 watered today')).toBeInTheDocument())
    expect(react).toHaveBeenLastCalledWith('happy', expect.anything())
    await user.click(screen.getByRole('button', { name: 'Water Read' }))
    await waitFor(() => expect(react).toHaveBeenLastCalledWith('celebrating', expect.anything()))
    expect(screen.getByText('2 of 2 watered today')).toBeInTheDocument()
  })

  it('selecting a plant shows its stats and heatmap, and Close hides it', async () => {
    fakeApi([habitSeed('Walk', { why: 'It clears my head' }), logSeed('Walk', 0), logSeed('Walk', -1), logSeed('Walk', -2)])
    const { user } = mount()
    await user.click(await garden('Walk'))
    const detail = await screen.findByRole('region', { name: 'Walk details' })
    const d = within(detail)
    expect(d.getByText('It clears my head')).toBeInTheDocument()
    expect(d.getByText('Current streak').nextElementSibling).toHaveTextContent('3 days')
    expect(d.getByText('Total waterings').nextElementSibling).toHaveTextContent('3')
    expect(d.getByText('Last 30 days').nextElementSibling).toHaveTextContent('%')
    expect(d.getByText(/more waterings to Budding|more watering to Budding/)).toBeInTheDocument()
    expect(d.getByRole('button', { name: lbl(0, 'done') })).toBeInTheDocument()
    expect(d.getByRole('button', { name: lbl(-1, 'done') })).toBeInTheDocument()
    expect(d.getByRole('button', { name: lbl(-3, 'missed') })).toBeInTheDocument()
    expect(d.getAllByRole('button', { name: /: (done|missed|not due|before you started|not done yet)$/ })).toHaveLength(35)
    expect(d.getByText('Forgot a day? Tap it to water it.')).toBeInTheDocument()
    await user.click(d.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Walk details' })).not.toBeInTheDocument()
  })

  it('back-fills yesterday from the heatmap', async () => {
    const { calls } = fakeApi([habitSeed('Walk')])
    const { user } = mount()
    await user.click(await garden('Walk'))
    await user.click(await screen.findByRole('button', { name: lbl(-1, 'missed') }))
    await waitFor(() => expect(writes(calls, 'habit_log', 'POST')).toHaveLength(1))
    expect(writes(calls, 'habit_log', 'POST')[0].body).toMatchObject({ date: day(-1), clientId: habitLogClientId('Walk', day(-1)), data: { habitId: 'Walk', count: 1 } })
    expect(await screen.findByRole('button', { name: lbl(-1, 'done') })).toBeInTheDocument()
  })

  it('labels days that are not due or before the habit started', async () => {
    fakeApi([habitSeed('Walk', { days: [parseISO(TODAY).getDay()] }, day(-2))])
    const { user } = mount()
    await user.click(await garden('Walk'))
    expect(await screen.findByRole('button', { name: lbl(-1, 'not due') })).toBeDisabled()
    expect(screen.getByRole('button', { name: lbl(-3, 'before you started') })).toBeDisabled()
  })

  it('archives a habit, then restores it', async () => {
    fakeApi([habitSeed('Walk'), habitSeed('Read')])
    const { user } = mount()
    await user.click(await garden('Walk'))
    await user.click(within(await screen.findByRole('region', { name: 'Walk details' })).getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Walk:/ })).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Water Walk' })).not.toBeInTheDocument()
    await user.click(await screen.findByText('Archived (1)'))
    await user.click(screen.getByRole('button', { name: 'Restore Walk' }))
    expect(await garden('Walk')).toBeInTheDocument()
    expect(screen.queryByText(/^Archived/)).not.toBeInTheDocument()
  })

  it('deletes an archived habit after confirming: logs first, then the habit', async () => {
    const { calls, store } = fakeApi([habitSeed('Walk', { archived: true }), habitSeed('Read'), logSeed('Walk', -1), logSeed('Walk', -2), logSeed('Read', -1)])
    const { user } = mount()
    await user.click(await screen.findByText('Archived (1)'))
    await user.click(screen.getByRole('button', { name: 'Delete Walk' }))
    expect(screen.getByText('Delete this habit and its watering history?')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(3))
    const dels = calls.filter((c) => c.method === 'DELETE').map((c) => c.url)
    expect(dels.slice(0, 2).every((u) => u.includes('/records/habit_log/'))).toBe(true)
    expect(dels[2]).toContain('/records/habit/Walk')
    expect(store.map((r) => r.id).sort()).toEqual(['Read', 'log-Read--1'])
  })

  it('edits a habit and deletes it from the form with a confirm', async () => {
    const { calls } = fakeApi([habitSeed('Walk')])
    const { user } = mount()
    await user.click(await garden('Walk'))
    await user.click(within(await screen.findByRole('region', { name: 'Walk details' })).getByRole('button', { name: 'Edit' }))
    const d = within(dialog())
    expect(d.getByLabelText('Name')).toHaveValue('Walk')
    await user.click(d.getByRole('button', { name: 'Delete' }))
    await user.click(d.getByRole('button', { name: 'Keep it' }))
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0)
    await user.clear(d.getByLabelText('Name'))
    await user.type(d.getByLabelText('Name'), 'Long walk')
    await user.click(d.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes(calls, 'habit', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'habit', 'PUT')[0].body.data).toMatchObject({ name: 'Long walk', plant: 'tulip' })
    expect(await garden('Long walk')).toBeInTheDocument()
  })

  it('shows a gentle line for a thirsty plant', async () => {
    fakeApi([habitSeed('Walk', { plant: 'rose' }), logSeed('Walk', -10)])
    mount()
    expect(await screen.findByText('Your rose could use some water.')).toBeInTheDocument()
  })

  it('shows an error state and retries', async () => {
    const { flags } = fakeApi([habitSeed('Walk')])
    flags.fail = true
    const { user } = mount()
    expect(await screen.findByText('We could not load your garden.')).toBeInTheDocument()
    flags.fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await garden('Walk')).toBeInTheDocument()
  })
})
