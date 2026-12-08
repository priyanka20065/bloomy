import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { Health } from '../pages/Health'
import { LiverHub } from '../pages/LiverHub'
import { PcosHub } from '../pages/PcosHub'

const TODAY = todayISO()
const rel = (n: number) => toISO(addDays(parseISO(TODAY), n))

interface Rec {
  id: string
  type: string
  clientId: string | null
  date: string | null
  data: Record<string, unknown>
  createdAt: string
  updatedAt: string
}
interface Call {
  method: string
  url: string
  body: any
}
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

/** Stateful in-memory fake of the records API. */
function fakeApi(opts: { seed?: Seed[]; down?: boolean; profile?: Record<string, unknown> } = {}) {
  const calls: Call[] = []
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: `2025-01-0${(i % 9) + 1}`, updatedAt: '' }))
  const profile = { onboardingCompleted: true, ...(opts.profile ?? {}) }
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile })
    if (opts.down) return json({ error: 'Cannot reach the server' }, 503)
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
    const dup = body.clientId ? store.find((r) => r.clientId === body.clientId) : undefined
    if (dup) return json(dup)
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store }
}

function signIn(profile: Record<string, unknown> = {}) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, ...profile } }))
}

function mount(ui: React.ReactElement) {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>{ui}</BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}

const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))

beforeEach(() => signIn())
afterEach(() => vi.unstubAllGlobals())

describe('PCOS hub', () => {
  it('renders with no data: disclaimer, friendly empty states and the check-in form', async () => {
    fakeApi()
    mount(<PcosHub />)
    expect(await screen.findByRole('heading', { name: 'PCOS Hub' })).toBeInTheDocument()
    expect(screen.getAllByText(/does not diagnose or treat PCOS/).length).toBeGreaterThan(0)
    expect(await screen.findByText('No notes yet')).toBeInTheDocument()
    expect(screen.getByText('Nothing booked')).toBeInTheDocument()
    expect(screen.getByText('No entries this week')).toBeInTheDocument()
    expect(screen.getByText(/Log at least two periods in the Period Tracker/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save check-in' })).toBeInTheDocument()
    expect(screen.getByText('Good to know')).toBeInTheDocument()
    expect(screen.getByText(/A quick check-in today is a nice way to start/)).toBeInTheDocument()
  })

  it('renders seeded data: weekly averages, trend text alternative and cycle regularity from the period records', async () => {
    fakeApi({
      seed: [
        { type: 'wellness_log', date: rel(0), data: { energy: 4, exerciseMin: 30, sleepHours: 8 } },
        { type: 'wellness_log', date: rel(-1), data: { energy: 2, exerciseMin: 0 } },
        { type: 'period', date: rel(-80), data: { start: rel(-80) } },
        { type: 'period', date: rel(-50), data: { start: rel(-50) } },
        { type: 'period', date: rel(-10), data: { start: rel(-10) } },
      ],
    })
    mount(<PcosHub />)
    const week = await screen.findByRole('region', { name: 'Weekly summary' })
    expect(within(week).getByText(/Checked in 2 of 7 days/)).toBeInTheDocument()
    expect(within(week).getByLabelText('Energy average 3 /5')).toBeInTheDocument()
    const cycle = screen.getByRole('region', { name: 'Cycle regularity' })
    expect(within(cycle).getByText(/2 logged cycles, from 30 to 40 days \(average 35\)/)).toBeInTheDocument()
    expect(within(cycle).getByText(/Your cycle lengths vary. It is worth mentioning this to your doctor./)).toBeInTheDocument()
    expect(screen.getByRole('figure', { name: /Energy weekly average\. .*Week to .*: 3 \/5/ })).toBeInTheDocument()
  })

  it('creates today\'s check-in, then updates the same record, and the bunny reacts', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    const { react } = mount(<PcosHub />)
    await screen.findByRole('button', { name: 'Save check-in' })
    await user.click(screen.getByRole('radio', { name: 'Energy: 4' }))
    await user.click(screen.getByRole('radio', { name: 'Acne: 2' }))
    await user.click(screen.getByRole('radio', { name: 'Calm' }))
    await user.type(screen.getByLabelText('Sleep (hours)'), '7.5')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText('Check-in saved.')).toBeInTheDocument()
    const created = writes(api.calls, 'wellness_log', 'POST')
    expect(created).toHaveLength(1)
    expect(created[0].body).toMatchObject({ clientId: `wellness_log-${TODAY}`, date: TODAY, data: { energy: 4, acne: 2, mood: 'calm', sleepHours: 7.5 } })
    expect(react).toHaveBeenLastCalledWith('motivational', expect.objectContaining({ line: expect.any(String) }))

    await user.click(screen.getByRole('radio', { name: 'Energy: 5' }))
    await user.type(screen.getByLabelText('Exercise (minutes)'), '45')
    await user.click(screen.getByRole('button', { name: 'Update check-in' }))
    expect(await screen.findByText('Check-in updated.')).toBeInTheDocument()
    expect(writes(api.calls, 'wellness_log', 'POST')).toHaveLength(1)
    const put = writes(api.calls, 'wellness_log', 'PUT')
    expect(put).toHaveLength(1)
    expect(put[0].url).toContain('/wellness_log/new-1')
    expect(put[0].body.data).toMatchObject({ energy: 5, acne: 2, sleepHours: 7.5, exerciseMin: 45 })
    expect(react).toHaveBeenLastCalledWith('excited', expect.anything())
  })

  it('shows field errors and sends nothing for out of range answers or an empty check-in', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<PcosHub />)
    await user.click(await screen.findByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText('Add at least one answer before saving.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Sleep (hours)'), '30')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText('Sleep must be between 0 and 24')).toBeInTheDocument()
    expect(screen.getByLabelText('Sleep (hours)')).toHaveAttribute('aria-invalid', 'true')
    expect(writes(api.calls, 'wellness_log')).toHaveLength(0)
  })

  it('adds, edits and deletes a note', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<PcosHub />)
    await screen.findByText('No notes yet')
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    expect(await screen.findByText('Add a title')).toBeInTheDocument()
    expect(screen.getByText('Write a few words')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Note title'), 'Ask about sleep')
    await user.type(screen.getByLabelText('Note'), 'Is my sleep pattern ok?')
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    expect(await screen.findByRole('heading', { name: 'Ask about sleep' })).toBeInTheDocument()
    expect(writes(api.calls, 'health_note', 'POST')[0].body).toMatchObject({ date: TODAY, data: { hub: 'pcos', title: 'Ask about sleep', body: 'Is my sleep pattern ok?' } })

    await user.click(screen.getByRole('button', { name: 'Edit note Ask about sleep' }))
    expect(screen.getByLabelText('Note title')).toHaveValue('Ask about sleep')
    await user.clear(screen.getByLabelText('Note title'))
    await user.type(screen.getByLabelText('Note title'), 'Sleep question')
    await user.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByRole('heading', { name: 'Sleep question' })).toBeInTheDocument()
    expect(writes(api.calls, 'health_note', 'PUT')[0].body.data.title).toBe('Sleep question')

    await user.click(screen.getByRole('button', { name: 'Delete note Sleep question' }))
    expect(writes(api.calls, 'health_note', 'DELETE')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Confirm delete note Sleep question' }))
    await waitFor(() => expect(screen.getByText('No notes yet')).toBeInTheDocument())
    expect(writes(api.calls, 'health_note', 'DELETE')).toHaveLength(1)
  })

  it('shows only this hub\'s notes', async () => {
    fakeApi({ seed: [{ type: 'health_note', date: rel(-1), data: { hub: 'liver', title: 'Liver only', body: 'x' } }, { type: 'health_note', date: rel(-1), data: { hub: 'pcos', title: 'Mine', body: 'y' } }] })
    mount(<PcosHub />)
    expect(await screen.findByRole('heading', { name: 'Mine' })).toBeInTheDocument()
    expect(screen.queryByText('Liver only')).not.toBeInTheDocument()
  })

  it('adds an appointment, marks it done and deletes it', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<PcosHub />)
    await screen.findByText('Nothing booked')
    await user.click(screen.getByRole('button', { name: 'Add appointment' }))
    expect(await screen.findByText('Add who you are seeing')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Appointment date'))
    await user.type(screen.getByLabelText('Appointment date'), rel(3))
    await user.type(screen.getByLabelText('Time (optional)'), '09:30')
    await user.type(screen.getByLabelText('Doctor'), 'Dr. Rao')
    await user.type(screen.getByLabelText('Reason (optional)'), 'Cycle review')
    await user.click(screen.getByRole('button', { name: 'Add appointment' }))
    expect(await screen.findByRole('heading', { name: 'Dr. Rao' })).toBeInTheDocument()
    expect(writes(api.calls, 'appointment', 'POST')[0].body).toMatchObject({ date: rel(3), data: { doctor: 'Dr. Rao', time: '09:30', reason: 'Cycle review', hub: 'pcos' } })
    expect(screen.queryByText('Nothing booked')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark done: Dr. Rao' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark not done: Dr. Rao' })).toBeInTheDocument())
    expect(writes(api.calls, 'appointment', 'PUT')[0].body.data).toMatchObject({ doctor: 'Dr. Rao', done: true })
    expect(screen.getByText('Done')).toBeInTheDocument()
    expect(screen.getByText('Nothing booked')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete appointment Dr. Rao' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete appointment Dr. Rao' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Dr. Rao' })).not.toBeInTheDocument())
  })

  it('does not crash when the backend is down: shows an error with retry', async () => {
    const api = fakeApi({ down: true })
    mount(<PcosHub />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load your PCOS hub/)
    expect(screen.getByRole('heading', { name: 'PCOS Hub' })).toBeInTheDocument()
    const before = api.calls.length
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(api.calls.length).toBeGreaterThan(before))
  })

  it('toasts and keeps the form when a save fails', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<PcosHub />)
    await screen.findByRole('button', { name: 'Save check-in' })
    const real = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => (i?.method === 'POST' ? new Response(JSON.stringify({ error: 'Cannot reach the server' }), { status: 503 }) : real(u, i))))
    await user.click(screen.getByRole('radio', { name: 'Energy: 3' }))
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText('Cannot reach the server')).toBeInTheDocument()
    expect(screen.queryByText('Check-in saved.')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Energy: 3' })).toHaveAttribute('aria-checked', 'true')
    expect(api.store.filter((r) => r.type === 'wellness_log')).toHaveLength(0)
  })
})

describe('Fatty liver hub', () => {
  it('renders with no data and shows the medical disclaimers', async () => {
    fakeApi()
    mount(<LiverHub />)
    expect(await screen.findByRole('heading', { name: 'Fatty Liver Hub' })).toBeInTheDocument()
    expect(screen.getAllByText(/does not diagnose or treat fatty liver/).length).toBeGreaterThan(0)
    expect(await screen.findByText('No lab results yet')).toBeInTheDocument()
    expect(screen.getByText(/Bloomly does not diagnose\. Discuss results with your doctor\./)).toBeInTheDocument()
    expect(screen.getByText(/Skip this if you prefer/)).toBeInTheDocument()
    expect(screen.getByText(/Today:/)).toHaveTextContent('0 ml of 2,200 ml')
  })

  it('renders seeded hydration, steps, weight and lab history', async () => {
    signIn({ waterGoalMl: 2000 })
    fakeApi({
      seed: [
        { type: 'water', date: TODAY, data: { ml: 500 } },
        { type: 'water', date: TODAY, data: { ml: 250 } },
        { type: 'wellness_log', date: TODAY, data: { steps: 8000, exerciseMin: 20 } },
        { type: 'weight_log', date: rel(-20), data: { kg: 70 } },
        { type: 'weight_log', date: rel(-2), data: { kg: 68.5 } },
        { type: 'lab_result', date: rel(-90), data: { test: 'alt', value: 60, unit: 'U/L' } },
        { type: 'lab_result', date: rel(-10), data: { test: 'alt', value: 48, unit: 'U/L', labName: 'City Lab' } },
      ],
    })
    mount(<LiverHub />)
    const hydration = await screen.findByRole('region', { name: 'Hydration' })
    expect(within(hydration).getByText(/Today:/)).toHaveTextContent('750 ml of 2,000 ml')
    expect(screen.getByRole('figure', { name: /Daily steps\. .*8,000 steps/ })).toBeInTheDocument()
    const weight = screen.getByRole('region', { name: 'Weight trend' })
    expect(within(weight).getByText(/Latest:/)).toHaveTextContent('68.5 kg')
    expect(within(weight).getByText(/Latest:/)).toHaveTextContent('down 1.5 kg')
    const alt = screen.getByRole('listitem', { name: 'ALT history' })
    expect(within(alt).getByText('48 U/L')).toBeInTheDocument()
    expect(within(alt).getByText(/down 12 from the result on/)).toBeInTheDocument()
    expect(within(alt).getByText(/Typical lab range: 7 to 56 U\/L\. Ranges differ between labs, so ask your doctor\./)).toBeInTheDocument()
    expect(within(alt).getByRole('figure', { name: /ALT results over time/ })).toBeInTheDocument()
    expect(within(alt).getAllByRole('button', { name: /^Edit ALT result/ })).toHaveLength(2)
  })

  it('adds a lab result and extends the per-test history, then edits and deletes it', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ seed: [{ type: 'lab_result', date: rel(-60), data: { test: 'ast', value: 30, unit: 'U/L' } }] })
    mount(<LiverHub />)
    const form = await screen.findByRole('form', { name: 'Add lab result' })
    const f = within(form)
    await user.click(f.getByRole('button', { name: 'Add result' }))
    expect(await f.findByText('Enter the number from your report')).toBeInTheDocument()
    await user.selectOptions(f.getByLabelText('Test'), 'ast')
    await user.type(f.getByLabelText('Value'), '36')
    expect(f.getByLabelText('Unit')).toHaveValue('U/L')
    await user.click(f.getByRole('button', { name: 'Add result' }))
    const ast = await screen.findByRole('listitem', { name: 'AST history' })
    await waitFor(() => expect(within(ast).getByText('36 U/L')).toBeInTheDocument())
    expect(within(ast).getByText(/up 6 from the result on/)).toBeInTheDocument()
    expect(writes(api.calls, 'lab_result', 'POST')[0].body).toMatchObject({ date: TODAY, data: { test: 'ast', value: 36, unit: 'U/L' } })

    // the first Edit button belongs to the newest result
    await user.click(within(ast).getAllByRole('button', { name: /^Edit AST result of/ })[0])
    const editForm = screen.getByRole('form', { name: 'Edit lab result' })
    expect(within(editForm).getByLabelText('Value')).toHaveValue(36)
    await user.clear(within(editForm).getByLabelText('Value'))
    await user.type(within(editForm).getByLabelText('Value'), '33')
    await user.click(within(editForm).getByRole('button', { name: 'Save result' }))
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'AST history' })).getByText('33 U/L')).toBeInTheDocument())
    expect(writes(api.calls, 'lab_result', 'PUT')[0].body.data.value).toBe(33)

    const first = within(screen.getByRole('listitem', { name: 'AST history' })).getAllByRole('button', { name: /^Delete AST result/ })[0]
    await user.click(first)
    await user.click(within(screen.getByRole('listitem', { name: 'AST history' })).getByRole('button', { name: /^Confirm delete AST result/ }))
    await waitFor(() => expect(writes(api.calls, 'lab_result', 'DELETE')).toHaveLength(1))
  })

  it('does not show a typical range when the unit differs from the one the range is written in', async () => {
    fakeApi({ seed: [{ type: 'lab_result', date: rel(-1), data: { test: 'alt', value: 0.8, unit: 'ukat/L' } }] })
    mount(<LiverHub />)
    const alt = await screen.findByRole('listitem', { name: 'ALT history' })
    expect(within(alt).queryByText(/Typical lab range/)).not.toBeInTheDocument()
  })

  it('logs a weight and shows liver specific check-in fields', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<LiverHub />)
    const form = await screen.findByRole('form', { name: 'Add weight' })
    await user.type(within(form).getByLabelText('Weight (kg)'), '19')
    await user.click(within(form).getByRole('button', { name: 'Add weight' }))
    expect(await within(form).findByText('Weight must be between 20 and 400')).toBeInTheDocument()
    await user.clear(within(form).getByLabelText('Weight (kg)'))
    await user.type(within(form).getByLabelText('Weight (kg)'), '64.2')
    await user.click(within(form).getByRole('button', { name: 'Add weight' }))
    expect(await screen.findByText(/Latest:/)).toHaveTextContent('64.2 kg')
    expect(writes(api.calls, 'weight_log', 'POST')[0].body).toMatchObject({ date: TODAY, data: { kg: 64.2 } })
    const checkin = screen.getByRole('form', { name: `Wellness check-in for ${TODAY}` })
    expect(within(checkin).getByLabelText('Steps')).toBeInTheDocument()
    expect(within(checkin).getByLabelText('Alcohol units')).toBeInTheDocument()
    expect(within(checkin).queryByRole('radiogroup', { name: 'Acne' })).not.toBeInTheDocument()
  })

  it('saves a liver check-in with nutrition numbers and keeps fields this hub does not show', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ seed: [{ type: 'wellness_log', date: TODAY, data: { acne: 2, energy: 3 } }] })
    mount(<LiverHub />)
    await screen.findByRole('button', { name: 'Update check-in' })
    await user.type(screen.getByLabelText('Steps'), '9000')
    await user.type(screen.getByLabelText('Vegetable servings'), '4')
    await user.click(screen.getByRole('button', { name: 'Update check-in' }))
    await waitFor(() => expect(writes(api.calls, 'wellness_log', 'PUT')).toHaveLength(1))
    expect(writes(api.calls, 'wellness_log', 'PUT')[0].body.data).toMatchObject({ acne: 2, energy: 3, steps: 9000, nutrition: { veg: 4 } })
  })

  it('shows an error state instead of crashing when the backend is down', async () => {
    fakeApi({ down: true })
    mount(<LiverHub />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load your fatty liver hub/)
  })
})

describe('Health page PCOS card', () => {
  const PCOS_PROFILE = { conditions: ['PCOS', 'Fatty liver'] }
  beforeEach(() => signIn(PCOS_PROFILE))

  it('shows no PCOS card, link or copy to a user who did not choose PCOS', async () => {
    signIn({ conditions: ['Thyroid'] })
    fakeApi({ profile: { conditions: ['Thyroid'] } })
    mount(<Health />)
    await screen.findByRole('region', { name: 'Modules' })
    expect(screen.queryByRole('region', { name: 'PCOS and hormonal harmony' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Open PCOS Hub/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/PCOS/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Fatty Liver Hub/ })).not.toBeInTheDocument()
  })
  it('shows a friendly prompt linking to the hub when nothing is logged', async () => {
    fakeApi({ profile: PCOS_PROFILE })
    mount(<Health />)
    expect(await screen.findByText(/A quick check-in in the PCOS Hub starts your weekly picture/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open PCOS Hub/ })).toHaveAttribute('href', '/health/pcos-hub')
    expect(screen.queryByText('Glycemic')).not.toBeInTheDocument()
  })

  it('shows real numbers from the check-ins and period records', async () => {
    fakeApi({
      profile: PCOS_PROFILE,
      seed: [
        { type: 'wellness_log', date: TODAY, data: { energy: 4, exerciseMin: 40 } },
        { type: 'period', date: rel(-60), data: { start: rel(-60) } },
        { type: 'period', date: rel(-32), data: { start: rel(-32) } },
      ],
    })
    mount(<Health />)
    const card = await screen.findByRole('region', { name: 'PCOS and hormonal harmony' })
    await waitFor(() => expect(within(card).getByText('1 of 7 days')).toBeInTheDocument())
    expect(within(card).getByText('4 /5')).toBeInTheDocument()
    expect(within(card).getByText('40 min')).toBeInTheDocument()
    expect(within(card).getByText(/1 logged cycle, average 28 days/)).toBeInTheDocument()
  })

  it('falls back to the prompt when the backend is down', async () => {
    fakeApi({ down: true, profile: PCOS_PROFILE })
    mount(<Health />)
    expect(await screen.findByText(/A quick check-in in the PCOS Hub/)).toBeInTheDocument()
  })
})
