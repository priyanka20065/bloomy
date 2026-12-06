import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, todayISO, toISO } from '../lib/dates'
import { Appointments } from '../pages/Appointments'

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
const TODAY = todayISO()
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))
const tomorrow = day(1)

function fakeApi(seed: { date: string; data: Record<string, unknown> }[] = [], opts: { failGets?: number } = {}) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ ...r, id: `seed-${i}`, type: 'appointment', clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  let fails = opts.failGets ?? 0
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true } })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)!
    const [, type, id] = m
    if (method === 'GET') {
      if (fails > 0) {
        fails--
        return new Response(JSON.stringify({ message: 'boom' }), { status: 500 })
      }
      return json(store.filter((r) => r.type === type))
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
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  }))
  return { calls, store }
}

function mount() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true } }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <Appointments />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}
const writes = (calls: Call[], m: string) => calls.filter((c) => c.method === m && c.url.includes('/records/appointment'))
const btn = (name: string | RegExp) => screen.findByRole('button', { name })
afterEach(() => vi.unstubAllGlobals())

describe('Appointments page', () => {
  it('shows the empty state', async () => {
    fakeApi()
    mount()
    expect(await screen.findByText('Nothing booked')).toBeInTheDocument()
    expect(screen.getByText('Add your next visit and the questions you want to ask.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add an appointment' })).toBeInTheDocument()
  })

  it('adds an appointment with every field', async () => {
    const user = userEvent.setup()
    const { calls } = fakeApi()
    const { react } = mount()
    await user.click(await btn('Add appointment'))
    const dlg = screen.getByRole('dialog')
    expect(dlg).toHaveAttribute('aria-modal', 'true')
    await user.type(screen.getByLabelText('With'), 'Dr Rao')
    await user.selectOptions(screen.getByLabelText('Type'), 'checkup')
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: tomorrow } })
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '09:30' } })
    await user.selectOptions(screen.getByLabelText('Length'), '45')
    await user.type(screen.getByLabelText('Place'), 'City Clinic')
    await user.type(screen.getByLabelText('Phone'), '+44 20 7946 0000')
    await user.type(screen.getByLabelText('Reason for the visit'), 'Yearly review')
    await user.type(screen.getByLabelText('Add a question'), 'What do my results mean?{Enter}')
    expect(writes(calls, 'POST')).toHaveLength(0)
    expect(screen.getByLabelText('Question 1')).toHaveValue('What do my results mean?')
    await user.type(screen.getByLabelText('Add a question'), 'Anything to avoid?{Enter}')
    await user.click(screen.getByRole('button', { name: 'Remove question 2' }))
    await user.type(screen.getByLabelText('Add a question'), 'Next steps?{Enter}')
    await user.selectOptions(screen.getByLabelText('Reminder'), '60')
    expect(screen.getByText('Your reminder choice is saved now. Bloomly can remind you while the app is open once you turn on appointment reminders in Reminders settings (account menu).')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes(calls, 'POST')).toHaveLength(1))
    expect(writes(calls, 'POST')[0].body.date).toBe(tomorrow)
    expect(writes(calls, 'POST')[0].body.data).toEqual({
      doctor: 'Dr Rao',
      kind: 'checkup',
      time: '09:30',
      durationMin: 45,
      place: 'City Clinic',
      phone: '+44 20 7946 0000',
      reason: 'Yearly review',
      questions: ['What do my results mean?', 'Next steps?'],
      remindBefore: 60,
      hub: 'general',
    })
    expect(react).toHaveBeenCalledWith('motivational', expect.anything())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('Tomorrow at 09:30')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Call \+44 20 7946 0000/ })).toHaveAttribute('href', 'tel:+442079460000')
  })

  it('shows an inline error and sends nothing when "With" is missing', async () => {
    const user = userEvent.setup()
    const { calls } = fakeApi()
    mount()
    await user.click(await btn('Add appointment'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Add who the appointment is with')
    expect(writes(calls, 'POST')).toHaveLength(0)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Next up card shows the countdown, details and "+N more" questions', async () => {
    fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao', kind: 'scan', time: '09:30', durationMin: 30, place: 'Ward 3', reason: 'Check', questions: ['a', 'b', 'c', 'd', 'e'] } }])
    mount()
    expect(await screen.findByText('Tomorrow at 09:30')).toBeInTheDocument()
    const card = screen.getByRole('region', { name: 'Next up' })
    expect(within(card).getByText(/Scan · With Dr Rao/)).toBeInTheDocument()
    expect(within(card).getByText(/09:30 · 30 min/)).toBeInTheDocument()
    expect(within(card).getByText('Ward 3')).toBeInTheDocument()
    expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    expect(within(card).getByText('+2 more')).toBeInTheDocument()
  })

  it('Mark done moves it to Past with a Done badge', async () => {
    const user = userEvent.setup()
    const { calls } = fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao', time: '09:30' } }])
    mount()
    await user.click(await btn('Mark done: Dr Rao'))
    await waitFor(() => expect(writes(calls, 'PUT')).toHaveLength(1))
    expect(writes(calls, 'PUT')[0].body.data).toMatchObject({ doctor: 'Dr Rao', done: true })
    const past = await screen.findByRole('region', { name: 'Past' })
    expect(within(past).getByText('Done')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Next up' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Mark not done: Dr Rao' })).toBeInTheDocument()
  })

  it('editing keeps hub, questions and unknown keys', async () => {
    const user = userEvent.setup()
    const { calls } = fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao', time: '09:30', hub: 'pcos', questions: ['Q one'], someFutureKey: { a: 1 } } }])
    mount()
    await user.click(await screen.findByRole('button', { name: /^Edit appointment with Dr Rao on Tomorrow/ }))
    expect(screen.getByLabelText('Show in')).toHaveValue('pcos')
    expect(screen.getByLabelText('Notes after the visit')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '10:15' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes(calls, 'PUT')).toHaveLength(1))
    const put = writes(calls, 'PUT')[0].body
    expect(put.date).toBe(tomorrow)
    expect(put.data).toMatchObject({ doctor: 'Dr Rao', time: '10:15', hub: 'pcos', questions: ['Q one'], someFutureKey: { a: 1 } })
    expect(await screen.findByText('Tomorrow at 10:15')).toBeInTheDocument()
  })

  it('delete asks first; "Keep it" does nothing', async () => {
    const user = userEvent.setup()
    const { calls } = fakeApi([
      { date: tomorrow, data: { doctor: 'Dr Rao' } },
      { date: day(3), data: { doctor: 'Dr Lee' } },
    ])
    mount()
    await user.click(await btn('Delete appointment with Dr Lee'))
    expect(screen.getByText('Delete this appointment?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(writes(calls, 'DELETE')).toHaveLength(0)
    expect(screen.getByText('With Dr Lee')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete appointment with Dr Lee' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(writes(calls, 'DELETE')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText('With Dr Lee')).toBeNull())
  })

  it('Add to calendar downloads a text/calendar file', async () => {
    const user = userEvent.setup()
    fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao', time: '09:30' } }])
    const create = vi.fn(() => 'blob:x')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    mount()
    await user.click(await btn('Add to calendar'))
    expect(create).toHaveBeenCalledTimes(1)
    const blob = (create.mock.calls[0] as unknown as [Blob])[0]
    expect(blob.type).toBe('text/calendar')
    expect(click).toHaveBeenCalled()
    click.mockRestore()
  })

  it('Past shows 5 first, then Show more', async () => {
    const user = userEvent.setup()
    fakeApi(Array.from({ length: 7 }, (_, i) => ({ date: day(-2 - i), data: { doctor: `Dr P${i}` } })))
    mount()
    const past = await screen.findByRole('region', { name: 'Past' })
    expect(within(past).getAllByRole('listitem')).toHaveLength(5)
    expect(within(past).getAllByRole('listitem')[0]).toHaveTextContent('Dr P0')
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(within(screen.getByRole('region', { name: 'Past' })).getAllByRole('listitem')).toHaveLength(7)
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('shows an error with retry', async () => {
    const user = userEvent.setup()
    fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao' } }], { failGets: 1 })
    mount()
    expect(await screen.findByText('We could not load your appointments.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/With Dr Rao/)).toBeInTheDocument()
  })
})
