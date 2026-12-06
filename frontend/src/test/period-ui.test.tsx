import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { PeriodCalendar } from '../components/period/PeriodCalendar'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BUNNY_LINES } from '../lib/bunny/lines'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { buildCalendar, predict, type CycleLogEntry, type PeriodData } from '../lib/period'
import { Health } from '../pages/Health'
import { PeriodTracker } from '../pages/PeriodTracker'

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

/** Stateful in-memory fake of the records API and PATCH /me/profile. */
function fakeApi(opts: { profile?: Record<string, unknown>; seed?: Omit<Rec, 'id' | 'createdAt' | 'updatedAt' | 'clientId'>[]; failWrites?: boolean; failFirstList?: boolean } = {}) {
  const calls: Call[] = []
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '', updatedAt: '' }))
  let profile = { onboardingCompleted: true, ...(opts.profile ?? {}) }
  let failList = opts.failFirstList ?? false
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const user = () => ({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me/profile')) {
      if (opts.failWrites) return json({ error: 'offline' }, 503)
      profile = { ...profile, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null)) }
      for (const [k, v] of Object.entries(body)) if (v === null) delete (profile as Record<string, unknown>)[k]
      return json(user())
    }
    if (url.startsWith('/api/me')) return json(user())
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id, qs] = m
    if (method === 'GET') {
      if (failList) {
        failList = false
        return json({ error: 'Cannot load' }, 500)
      }
      const q = new URLSearchParams(qs ?? '')
      const from = q.get('from') ?? '0000'
      const to = q.get('to') ?? '9999'
      return json(store.filter((r) => r.type === type && (!r.date || (r.date >= from && r.date <= to))))
    }
    if (opts.failWrites) return json({ error: 'Cannot reach the server' }, 503)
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
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store, profile: () => profile }
}

function signIn(profile: Record<string, unknown> = {}) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, ...profile } }))
}

function mount(ui = <PeriodTracker />) {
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
  return { bus, react }
}

afterEach(() => vi.unstubAllGlobals())

const writes = (calls: Call[], type: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`))

describe('PeriodCalendar', () => {
  const periods: PeriodData[] = [{ start: rel(-2), end: rel(2) }]
  const logs: CycleLogEntry[] = [{ date: rel(-1), flow: 'light', symptoms: ['cramps'] }]
  const pred = predict(periods, { profileCycleLength: 28, profilePeriodLength: 5, useLoggedAverage: true }, TODAY)!
  const model = buildCalendar(periods, logs, pred, TODAY)

  it('is a grid with a button per day labelled with the full date and its kinds', () => {
    render(<PeriodCalendar model={model} today={TODAY} selected={null} onSelect={() => {}} />)
    const grid = screen.getByRole('grid')
    expect(within(grid).getAllByRole('columnheader')).toHaveLength(7)
    const logged = within(grid).getByRole('button', { name: new RegExp(`${parseISO(rel(-1)).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}.*Period \\(logged\\).*Symptoms logged`) })
    expect(logged).toHaveAttribute('data-kind', 'period')
    expect(logged).toHaveAttribute('data-symptom', 'true')
    const todayBtn = grid.querySelector(`button[data-date="${TODAY}"]`)!
    expect(todayBtn).toHaveAttribute('aria-current', 'date')
    expect(todayBtn.getAttribute('aria-label')).toMatch(/, today/)
  })

  it('shows a distinct data-kind per estimate type and a legend naming every kind', () => {
    render(<PeriodCalendar model={model} today={TODAY} selected={null} onSelect={() => {}} />)
    const legend = screen.getByRole('list', { name: 'Calendar legend' })
    for (const name of ['Period (logged)', 'Predicted period (estimate)', 'Estimated ovulation', 'Estimated fertile window', 'Estimated PMS window', 'Symptoms logged']) {
      expect(within(legend).getByText(name)).toBeInTheDocument()
    }
    expect(screen.getByText(/are estimates from your history, not guarantees/)).toBeInTheDocument()
    const kinds = new Set([...document.querySelectorAll('button[data-date]')].map((b) => b.getAttribute('data-kind')))
    expect(kinds.has('period')).toBe(true)
    expect(kinds.has('none')).toBe(true)
  })

  it('marks each estimate kind on its own day', () => {
    const cur = pred.cycles[pred.currentIndex]
    expect(model.kinds(cur.ovulation)).toContain('ovulation')
    expect(model.kinds(pred.nextPeriod.start)).toContain('predictedPeriod')
    expect(model.kinds(cur.fertileStart)).toContain('fertile')
    expect(model.kinds(pred.nextPeriod.pmsStart)).toContain('pms')
  })

  it('keeps one day in the tab order and moves with the arrow keys', async () => {
    const user = userEvent.setup()
    render(<PeriodCalendar model={model} today={TODAY} selected={null} onSelect={() => {}} />)
    const tabbable = () => [...document.querySelectorAll('button[data-date]')].filter((b) => b.getAttribute('tabindex') === '0')
    expect(tabbable()).toHaveLength(1)
    const start = document.querySelector<HTMLButtonElement>(`button[data-date="${TODAY}"]`)!
    start.focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toHaveAttribute('data-date', rel(1))
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toHaveAttribute('data-date', rel(8))
    await user.keyboard('{ArrowLeft}{ArrowUp}')
    expect(document.activeElement).toHaveAttribute('data-date', rel(0))
    await user.keyboard('{Home}')
    expect((document.activeElement as HTMLElement).getAttribute('data-date')).toBe(rel(-parseISO(TODAY).getDay()))
    expect(tabbable()).toHaveLength(1)
  })

  it('changes month with PageDown and the buttons, and selects with Enter', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(<PeriodCalendar model={model} today={TODAY} selected={null} onSelect={onSelect} />)
    const title = () => screen.getByRole('heading').textContent
    const first = title()
    document.querySelector<HTMLButtonElement>(`button[data-date="${TODAY}"]`)!.focus()
    await user.keyboard('{PageDown}')
    expect(title()).not.toBe(first)
    expect(document.activeElement).toHaveAttribute('data-date')
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(title()).toBe(first)
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await user.click(screen.getByRole('button', { name: 'Today' }))
    expect(title()).toBe(first)
    const btn = document.querySelector<HTMLButtonElement>(`button[data-date="${TODAY}"]`)!
    btn.focus()
    await user.keyboard('{Enter}')
    expect(onSelect).toHaveBeenCalledWith(TODAY)
  })
})

describe('PeriodTracker page', () => {
  it('shows an empty state and logs a first period: record, profile PATCH and bunny periodSupport', async () => {
    signIn()
    const api = fakeApi()
    const { react } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'My period started today' }))
    await waitFor(() => expect(react).toHaveBeenCalled())
    const post = writes(api.calls, 'period')[0]
    expect(post.method).toBe('POST')
    expect(post.body).toMatchObject({ date: TODAY, data: { start: TODAY } })
    const patch = api.calls.find((c) => c.url.includes('/me/profile'))!
    expect(patch.body).toMatchObject({ lastPeriodStart: TODAY })
    expect(react).toHaveBeenCalledWith('periodSupport', expect.objectContaining({ line: expect.any(String) }))
    const line = react.mock.calls[0][1]!.line!
    expect(BUNNY_LINES.periodSupport).toContain(line)
    expect(await screen.findByText(/Cycle day 1/)).toBeInTheDocument()
    expect(screen.getAllByText(/estimate/i).length).toBeGreaterThan(0)
  })

  it('patches cycleLength with the logged average when it is on, and leaves it alone when off', async () => {
    const seed = [
      { type: 'period', date: rel(-87), data: { start: rel(-87), end: rel(-83) } },
      { type: 'period', date: rel(-59), data: { start: rel(-59), end: rel(-55) } },
      { type: 'period', date: rel(-29), data: { start: rel(-29), end: rel(-25) } },
    ]
    signIn({ lastPeriodStart: rel(-29), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({ seed, profile: { lastPeriodStart: rel(-29), cycleLength: 28, periodLength: 5 } })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Period started today' }))
    await waitFor(() => expect(api.calls.some((c) => c.url.includes('/me/profile'))).toBe(true))
    // gaps 28, 30, 29 average 29
    expect(api.calls.find((c) => c.url.includes('/me/profile'))!.body).toEqual({ lastPeriodStart: TODAY, cycleLength: 29 })
  })

  it('does not change cycleLength when "use my logged average" is off', async () => {
    const seed = [
      { type: 'period', date: rel(-59), data: { start: rel(-59) } },
      { type: 'period', date: rel(-29), data: { start: rel(-29) } },
    ]
    const profile = { lastPeriodStart: rel(-29), cycleLength: 28, periodLength: 5, useLoggedCycleAverage: false }
    signIn(profile)
    const api = fakeApi({ seed, profile })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Period started today' }))
    await waitFor(() => expect(api.calls.some((c) => c.url.includes('/me/profile'))).toBe(true))
    expect(api.calls.find((c) => c.url.includes('/me/profile'))!.body).toEqual({ lastPeriodStart: TODAY })
  })

  it('creates a cycle_log for a day and mirrors it into the symptom record, keeping Health-only chips', async () => {
    signIn({ lastPeriodStart: rel(-1), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({
      profile: { lastPeriodStart: rel(-1), cycleLength: 28, periodLength: 5 },
      seed: [{ type: 'symptom', date: TODAY, data: { selected: ['energy'] } }],
    })
    mount()
    const user = userEvent.setup()
    await screen.findByRole('radiogroup', { name: 'Flow' })
    await user.click(screen.getByRole('radio', { name: /Medium/ }))
    await user.click(screen.getByRole('button', { name: 'Cramps' }))
    await user.click(screen.getByRole('button', { name: 'Headaches' }))
    await user.type(screen.getByLabelText('Other symptoms'), 'sore knees')
    await user.type(screen.getByLabelText('Notes'), 'rest day')
    await user.click(screen.getByRole('button', { name: 'Save log' }))
    await screen.findByText('Saved')
    const log = writes(api.calls, 'cycle_log')[0]
    expect(log.method).toBe('POST')
    expect(log.body).toMatchObject({ clientId: `cycle_log-${TODAY}`, date: TODAY, data: { flow: 'medium', symptoms: ['cramps', 'headache'], other: 'sore knees', notes: 'rest day' } })
    const sym = writes(api.calls, 'symptom')[0]
    expect(sym.method).toBe('PUT')
    expect(sym.body.data.selected).toEqual(['cramps', 'headache', 'flow', 'energy'])
    // Unlock contract: non-empty selected on a day inside the menstrual phase.
    expect(api.store.find((r) => r.type === 'symptom')!.data.selected).not.toHaveLength(0)

    // Second save updates in place and un-ticks a symptom everywhere.
    await user.click(screen.getByRole('button', { name: 'Cramps' }))
    await user.click(screen.getByRole('button', { name: 'Update log' }))
    await waitFor(() => expect(writes(api.calls, 'cycle_log')).toHaveLength(2))
    expect(writes(api.calls, 'cycle_log')[1].method).toBe('PUT')
    await waitFor(() => expect(api.store.find((r) => r.type === 'symptom')!.data.selected).toEqual(['headache', 'flow', 'energy']))
  })

  it('creates the symptom record when none exists, and clears it when the log is emptied', async () => {
    signIn({ lastPeriodStart: rel(-1), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({ profile: { lastPeriodStart: rel(-1), cycleLength: 28, periodLength: 5 } })
    mount()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Bloating' }))
    await user.click(screen.getByRole('button', { name: 'Save log' }))
    await screen.findByText('Saved')
    expect(writes(api.calls, 'symptom')[0].body).toMatchObject({ clientId: `symptom-${TODAY}`, data: { selected: ['bloating'] } })
    await user.click(screen.getByRole('button', { name: 'Bloating' }))
    await user.click(screen.getByRole('button', { name: 'Update log' }))
    await waitFor(() => expect(api.store.some((r) => r.type === 'cycle_log')).toBe(false))
    expect(api.store.find((r) => r.type === 'symptom')!.data.selected).toEqual([])
  })

  it('opens another day from the calendar and logs it with that date', async () => {
    signIn({ lastPeriodStart: rel(-5), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({ profile: { lastPeriodStart: rel(-5), cycleLength: 28, periodLength: 5 } })
    mount()
    const user = userEvent.setup()
    await screen.findByRole('grid')
    await user.click(document.querySelector<HTMLButtonElement>(`button[data-date="${rel(-3)}"]`)!)
    expect(screen.getByRole('region', { name: /Log for/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Fatigue' }))
    await user.click(screen.getByRole('button', { name: 'Save log' }))
    await screen.findByText('Saved')
    expect(writes(api.calls, 'cycle_log')[0].body.date).toBe(rel(-3))
  })

  it('ends a period: updates the record and lastPeriodEnd', async () => {
    signIn({ lastPeriodStart: rel(-3), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({ profile: { lastPeriodStart: rel(-3), cycleLength: 28, periodLength: 5 }, seed: [{ type: 'period', date: rel(-3), data: { start: rel(-3) } }] })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Period ended today' }))
    await waitFor(() => expect(api.calls.some((c) => c.url.includes('/me/profile'))).toBe(true))
    expect(writes(api.calls, 'period')[0].body).toMatchObject({ date: rel(-3), data: { start: rel(-3), end: TODAY } })
    expect(api.calls.find((c) => c.url.includes('/me/profile'))!.body).toMatchObject({ lastPeriodEnd: TODAY })
  })

  it('explains when there is no started period to end', async () => {
    signIn({ lastPeriodStart: rel(-3), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({ profile: { lastPeriodStart: rel(-3), cycleLength: 28, periodLength: 5 } })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Period ended today' }))
    expect(await screen.findByText(/Log when your period started first/)).toBeInTheDocument()
    expect(writes(api.calls, 'period')).toHaveLength(0)
  })

  it('shows analytics from seeded history: averages, cycle bars, previous periods and insights', async () => {
    const seed = [
      { type: 'period', date: rel(-116), data: { start: rel(-116), end: rel(-112) } },
      { type: 'period', date: rel(-88), data: { start: rel(-88), end: rel(-84) } },
      { type: 'period', date: rel(-58), data: { start: rel(-58), end: rel(-53) } },
      { type: 'period', date: rel(-29), data: { start: rel(-29), end: rel(-25) } },
      { type: 'cycle_log', date: rel(-28), data: { flow: 'heavy', symptoms: ['cramps'] } },
      { type: 'cycle_log', date: rel(-27), data: { flow: 'light', symptoms: ['cramps', 'acne'] } },
      { type: 'cycle_log', date: rel(-26), data: { flow: 'none', symptoms: ['cramps'] } },
    ]
    signIn({ lastPeriodStart: rel(-29), cycleLength: 28, periodLength: 5 })
    fakeApi({ seed, profile: { lastPeriodStart: rel(-29), cycleLength: 28, periodLength: 5 } })
    mount()
    expect(await screen.findByText('Your last 3 cycles averaged 29 days.')).toBeInTheDocument()
    expect(screen.getByText(/Cramps was your most logged symptom \(3 of 3 logged days\)/)).toBeInTheDocument()
    expect(screen.getAllByTestId('cycle-bar')).toHaveLength(3)
    const prev = screen.getByRole('list', { name: 'Previous periods' })
    expect(within(prev).getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByText(/Your cycles varied by/)).toBeInTheDocument()
    expect(screen.getByText(/Your recent cycles look fairly steady/)).toBeInTheDocument()
    expect(screen.getByText(/not a diagnosis or medical advice/)).toBeInTheDocument()
  })

  it('flags irregular history in neutral wording', async () => {
    const seed = [
      { type: 'period', date: rel(-100), data: { start: rel(-100) } },
      { type: 'period', date: rel(-78), data: { start: rel(-78) } },
      { type: 'period', date: rel(-36), data: { start: rel(-36) } },
    ]
    signIn({ lastPeriodStart: rel(-36), cycleLength: 28, periodLength: 5 })
    fakeApi({ seed, profile: { lastPeriodStart: rel(-36), cycleLength: 28, periodLength: 5 } })
    mount()
    expect(await screen.findByText(/Your recent cycles vary more than usual/)).toBeInTheDocument()
    expect(screen.getByText(/worth mentioning to a doctor/)).toBeInTheDocument()
    expect(screen.queryByText(/diagnos(is|e)d?\b(?! or medical)/i)).toBeNull()
  })

  it('removes a logged period and clears the profile start when it was the only one', async () => {
    signIn({ lastPeriodStart: rel(-4), cycleLength: 28, periodLength: 5 })
    const api = fakeApi({ profile: { lastPeriodStart: rel(-4), cycleLength: 28, periodLength: 5 }, seed: [{ type: 'period', date: rel(-4), data: { start: rel(-4) } }] })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /Remove period starting/ }))
    await waitFor(() => expect(api.store.some((r) => r.type === 'period')).toBe(false))
    await waitFor(() => expect(api.profile()).not.toHaveProperty('lastPeriodStart'))
  })

  it('shows an ErrorState with retry when loading fails', async () => {
    signIn()
    fakeApi({ failFirstList: true })
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot load')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('grid')).toBeInTheDocument()
  })

  it('survives failed writes with a toast and no crash', async () => {
    signIn()
    const api = fakeApi({ failWrites: true })
    const { react } = mount()
    await userEvent.click(await screen.findByRole('button', { name: 'My period started today' }))
    expect(await screen.findByText('Cannot reach the server')).toBeInTheDocument()
    expect(react).not.toHaveBeenCalled()
    expect(api.store).toHaveLength(0)
    expect(screen.getByRole('grid')).toBeInTheDocument()
  })

  it('toggles "use my logged average" through the profile', async () => {
    signIn()
    const api = fakeApi({ seed: [{ type: 'period', date: rel(-4), data: { start: rel(-4) } }] })
    mount()
    const sw = await screen.findByRole('switch', { name: 'Use my logged average' })
    expect(sw).toBeChecked()
    await userEvent.click(sw)
    await waitFor(() => expect(api.profile()).toMatchObject({ useLoggedCycleAverage: false }))
  })
})

describe('Health links to the Period Tracker', () => {
  it('has a Log today\'s symptoms link', async () => {
    signIn({ lastPeriodStart: rel(-3), cycleLength: 28, periodLength: 5 })
    fakeApi({ profile: { lastPeriodStart: rel(-3), cycleLength: 28, periodLength: 5 } })
    mount(<Health />)
    const link = await screen.findByRole('link', { name: /Log today's symptoms/ })
    expect(link).toHaveAttribute('href', '/health/period-tracker')
  })
})
