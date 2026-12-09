/**
 * Partner screens (home, shared detail, Messages, Settings) against a fake server. The lock gate has its own
 * tests in partner-lock.test.tsx; here the area is already unlocked.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { todayISO } from '../lib/dates'
import { clearUnlock, setUnlock } from '../lib/partnerLock'
import { HubTiles } from '../pages/HubPage'
import { Partner } from '../pages/Partner'
import { PartnerMessagesScreen } from '../pages/PartnerMessagesScreen'
import { PartnerSettings } from '../pages/PartnerSettings'
import { PartnerShared } from '../pages/PartnerShared'

const TODAY = todayISO()
const NO_SHARE = { mood: false, moodNotes: false, cycle: false, water: false, steps: false, tasks: false }

interface Call {
  method: string
  path: string
  query: URLSearchParams
  body: any
  headers: Record<string, string>
}

interface Server {
  state: any
  view: any
  messages: any[]
  calls: Call[]
  fail: Record<string, { status: number; error: string }>
}

function fakeServer(state: any, extra: Partial<Server> = {}): Server {
  const s: Server = { state, view: {}, messages: [], calls: [], fail: {}, ...extra }
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url, 'http://localhost')
      const method = init?.method ?? 'GET'
      const path = u.pathname.replace(/^\/api/, '')
      const body = init?.body ? JSON.parse(String(init.body)) : null
      s.calls.push({ method, path, query: u.searchParams, body, headers: (init?.headers ?? {}) as Record<string, string> })
      const key = `${method} ${path}`
      if (s.fail[key]) return json({ error: s.fail[key].error }, s.fail[key].status)
      if (path === '/me') return json(JSON.parse(localStorage.getItem('bloomly.user') ?? '{}'))
      if (key === 'GET /partner') return json(s.state)
      if (key === 'POST /partner/invite') {
        s.state = { linked: false, invite: { code: 'ABCD2345', expiresAt: '2030-01-02T10:00:00Z' } }
        return json(s.state.invite, 200)
      }
      if (key === 'POST /partner/accept') {
        s.state = { linked: true, partner: { name: 'Sam' }, myShare: { ...NO_SHARE, mood: true }, theirShare: { ...NO_SHARE, mood: true }, unread: 0 }
        return json(s.state)
      }
      if (key === 'DELETE /partner') {
        s.state = { linked: false }
        return new Response(null, { status: 204 })
      }
      if (key === 'PUT /partner/share') {
        s.state = { ...s.state, myShare: body }
        return json(body)
      }
      if (key === 'PUT /partner/theme') return json(body)
      if (key === 'POST /partner/lock/lock') return new Response(null, { status: 204 })
      if (key === 'POST /partner/lock/change') return json({ token: 'new-token', expiresAt: '2999-01-01T00:00:00Z' })
      if (key === 'GET /partner/view') return json(s.view)
      if (key === 'POST /partner/tasks') return json({ id: 't-new', type: 'task', clientId: 'c', date: body.date ?? null, data: { ...body.data, addedBy: 'partner' }, createdAt: '', updatedAt: '' }, 201)
      if (method === 'PATCH' && path.startsWith('/partner/tasks/')) return json({ id: 'x', type: 'task', clientId: 'c', date: null, data: {}, createdAt: '', updatedAt: '' })
      if (method === 'DELETE' && path.startsWith('/partner/tasks/')) return new Response(null, { status: 204 })
      if (key === 'GET /partner/messages') {
        const after = u.searchParams.get('after')
        return json(s.messages.filter((m) => !after || m.createdAt > after))
      }
      if (key === 'POST /partner/messages') {
        const m = { id: `m${s.messages.length + 1}`, mine: true, text: body.text, createdAt: `2030-01-01T10:00:${String(10 + s.messages.length).padStart(2, '0')}Z`, readAt: null }
        s.messages.push(m)
        return json(m, 201)
      }
      if (key === 'POST /partner/messages/read') return json({ marked: 0 })
      return json({ error: 'nope' }, 404)
    }),
  )
  return s
}

const linked = (over: Record<string, unknown> = {}) => ({
  linked: true,
  partner: { name: 'Sam' },
  myShare: { ...NO_SHARE, mood: true },
  theirShare: { ...NO_SHARE },
  unread: 0,
  ...over,
})

function signIn(sex?: string) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena', profile: { onboardingCompleted: true, ...(sex ? { sex } : {}) } }))
}

function mount(path = '/life/partner', ui?: ReactElement) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <ToastProvider>
          {ui ?? (
            <Routes>
              <Route path="/life/partner" element={<Partner />} />
              <Route path="/life/partner/view/:category" element={<PartnerShared />} />
              <Route path="/life/partner/messages" element={<PartnerMessagesScreen />} />
              <Route path="/life/partner/settings" element={<PartnerSettings />} />
            </Routes>
          )}
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const task = (id: string, title: string, data: Record<string, unknown> = {}) => ({
  id,
  type: 'task',
  clientId: id,
  date: TODAY,
  data: { title, ...data },
  createdAt: '2030-01-01T00:00:00Z',
  updatedAt: '2030-01-01T00:00:00Z',
})

beforeEach(() => {
  signIn()
  setUnlock({ token: 'unlock-1', expiresAt: '2999-01-01T00:00:00Z' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  clearUnlock()
  localStorage.clear()
})

describe('Partner home: linking', () => {
  it('creates and shows an invite code with copy, and states the privacy line', async () => {
    fakeServer({ linked: false })
    const user = mount()
    // user-event installs its own clipboard when it is set up, so the spy goes on afterwards.
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
    await user.click(await screen.findByRole('button', { name: 'Get a code' }))
    expect(await screen.findByText('ABCD2345')).toBeTruthy()
    expect(screen.getByText(/Only what you switch on is shared/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Copy code/ }))
    expect(writeText).toHaveBeenCalledWith('ABCD2345')
    expect(screen.queryByRole('button', { name: /Share code/ })).toBeNull()
  })

  it('shows an existing invite and offers Share code when the browser can share', async () => {
    const share = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
    fakeServer({ linked: false, invite: { code: 'KKKK2222', expiresAt: '2030-01-02T10:00:00Z' } })
    const user = mount()
    expect(await screen.findByText('KKKK2222')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Share code/ }))
    expect(share).toHaveBeenCalledTimes(1)
  })

  it('links with a trimmed code and shows the server error for a wrong one', async () => {
    const server = fakeServer({ linked: false })
    const user = mount()
    const input = await screen.findByLabelText('Partner code')
    server.fail['POST /partner/accept'] = { status: 400, error: 'That code is wrong or has expired' }
    await user.type(input, '  abcd2345 ')
    await user.click(screen.getByRole('button', { name: 'Link up' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That code is wrong or has expired')
    expect(server.calls.find((c) => c.path === '/partner/accept')?.body).toEqual({ code: 'abcd2345' })
    delete server.fail['POST /partner/accept']
    await user.click(screen.getByRole('button', { name: 'Link up' }))
    expect(await screen.findByRole('heading', { name: 'Sam' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Settings/ })).toBeTruthy()
  })
})

describe('Partner settings: sharing and unlinking', () => {
  it('sends all six switches on change and keeps Mood notes disabled until Mood is on', async () => {
    const server = fakeServer(linked({ myShare: { ...NO_SHARE } }))
    const user = mount('/life/partner/settings')
    const notes = await screen.findByRole('switch', { name: 'Mood notes' })
    expect((notes as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('switch', { name: 'Water' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Water' }).getAttribute('aria-checked')).toBe('true'))
    expect(server.calls.find((c) => c.method === 'PUT')?.body).toEqual({ ...NO_SHARE, water: true })
    await user.click(screen.getByRole('switch', { name: 'Mood' }))
    await waitFor(() => expect((screen.getByRole('switch', { name: 'Mood notes' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(screen.getByRole('switch', { name: 'Mood notes' }))
    await user.click(screen.getByRole('switch', { name: 'Mood' }))
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'PUT').pop()?.body).toMatchObject({ mood: false, moodNotes: false }))
  })

  it('hides the cycle switch for a male profile and shows it otherwise', async () => {
    signIn('male')
    fakeServer(linked())
    mount('/life/partner/settings')
    await screen.findByRole('switch', { name: 'Water' })
    expect(screen.queryByRole('switch', { name: 'Period and cycle' })).toBeNull()
  })

  it('shows the cycle switch for other profiles', async () => {
    fakeServer(linked())
    mount('/life/partner/settings')
    expect(await screen.findByRole('switch', { name: 'Period and cycle' })).toBeTruthy()
  })

  it('asks before unlinking, and only unlinks on confirm', async () => {
    const server = fakeServer(linked())
    const user = mount('/life/partner/settings')
    await user.click(await screen.findByRole('button', { name: 'Unlink' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(server.calls.some((c) => c.method === 'DELETE')).toBe(false)
    await user.click(within(dialog).getByRole('button', { name: 'Keep link' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Unlink' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unlink' }))
    expect(await screen.findByRole('heading', { name: 'Invite your partner' })).toBeTruthy()
    expect(server.calls.filter((c) => c.method === 'DELETE' && c.path === '/partner')).toHaveLength(1)
  })
})

describe('Partner home and shared detail: what the partner shares', () => {
  it('lists only the shared categories with a summary, and opens the detail page', async () => {
    fakeServer(linked({ theirShare: { ...NO_SHARE, mood: true, water: true } }), {
      view: {
        mood: [{ date: TODAY, time: '08:30', mood: 'happy', score: 5 }],
        water: { goalMl: 2000, days: [{ date: TODAY, ml: 500 }] },
      },
    })
    const user = mount()
    const moodRow = await screen.findByRole('link', { name: /Mood/ })
    expect(moodRow.getAttribute('href')).toBe('/life/partner/view/mood')
    await waitFor(() => expect(moodRow.textContent).toContain('Feeling happy'))
    expect(moodRow.textContent).toContain('8:30')
    const waterRow = screen.getByRole('link', { name: /Water/ })
    await waitFor(() => expect(waterRow.textContent).toContain('500 of 2,000 ml'))
    expect(screen.queryByRole('link', { name: /Steps/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Period and cycle/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Tasks/ })).toBeNull()
    await user.click(waterRow)
    expect(await screen.findByText('500 of 2000 ml')).toBeTruthy()
    expect(screen.getAllByRole('progressbar', { name: /water/i })[0].getAttribute('aria-valuenow')).toBe('25')
    expect(screen.getAllByRole('progressbar')).toHaveLength(7)
  })

  it('shows mood notes only when the view carries them, and cycle status from the shared dates', async () => {
    const start = new Date()
    start.setDate(start.getDate() - 2)
    const iso = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
    fakeServer(linked({ theirShare: { ...NO_SHARE, mood: true, moodNotes: true, cycle: true } }), {
      view: {
        mood: [{ date: TODAY, time: null, mood: 'calm', score: 4, note: 'Slow morning' }],
        cycle: { lastPeriodStart: iso, cycleLength: 28, periodLength: 5, periods: [], logs: [] },
      },
    })
    const user = mount()
    const cycleRow = await screen.findByRole('link', { name: /Period and cycle/ })
    await waitFor(() => expect(cycleRow.textContent).toContain('Day 3 of period'))
    await user.click(screen.getByRole('link', { name: /Mood/ }))
    expect(await screen.findByText('Slow morning')).toBeTruthy()
  })

  it('shows the cycle status on the cycle detail page', async () => {
    const start = new Date()
    start.setDate(start.getDate() - 2)
    const iso = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
    fakeServer(linked({ theirShare: { ...NO_SHARE, cycle: true } }), {
      view: { cycle: { lastPeriodStart: iso, cycleLength: 28, periodLength: 5, periods: [], logs: [] } },
    })
    mount('/life/partner/view/cycle')
    expect(await screen.findByText('Period day 3')).toBeTruthy()
  })

  it('tells the person when nothing is shared, without a row per category or a view request', async () => {
    const server = fakeServer(linked())
    mount()
    expect(await screen.findByText(/has not shared anything with you yet/)).toBeTruthy()
    expect(server.calls.some((c) => c.path === '/partner/view')).toBe(false)
  })

  it('keeps the partner own tasks read-only and lets me change the ones I added', async () => {
    const server = fakeServer(linked({ theirShare: { ...NO_SHARE, tasks: true } }), {
      view: { tasks: [task('own-1', 'Their errand'), task('mine-1', 'Buy flowers', { addedBy: 'partner' })] },
    })
    const user = mount('/life/partner/view/tasks')
    expect(await screen.findByText('Their errand')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit Their errand' })).toBeNull()
    expect((screen.getByRole('button', { name: 'Complete Their errand' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Added by you')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Complete Buy flowers' }))
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH' && c.path === '/partner/tasks/mine-1')).toBe(true))
    const patch = server.calls.find((c) => c.method === 'PATCH')!
    expect(patch.body.data).toMatchObject({ done: true })
    expect(patch.body.data.addedBy).toBeUndefined()
  })

  it('adds a task for the partner and deletes one I added', async () => {
    const server = fakeServer(linked({ theirShare: { ...NO_SHARE, tasks: true } }), {
      view: { tasks: [task('mine-1', 'Buy flowers', { addedBy: 'partner' })] },
    })
    const user = mount('/life/partner/view/tasks')
    await user.type(await screen.findByLabelText('Add a task'), 'Book a table')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(server.calls.find((c) => c.method === 'POST' && c.path === '/partner/tasks')).toBeTruthy())
    expect(server.calls.find((c) => c.path === '/partner/tasks')!.body).toEqual({ date: TODAY, data: { title: 'Book a table' } })
    await user.click(screen.getByRole('button', { name: 'Edit Buy flowers' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Edit task')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: /delete/i }))
    const confirm = within(dialog).queryByRole('button', { name: /^(yes|delete)/i })
    if (confirm) await user.click(confirm)
    await waitFor(() => expect(server.calls.some((c) => c.method === 'DELETE' && c.path === '/partner/tasks/mine-1')).toBe(true))
  })

  it('sends the unlock header on every partner call', async () => {
    const server = fakeServer(linked({ theirShare: { ...NO_SHARE, water: true } }), {
      view: { water: { goalMl: 2000, days: [] } },
    })
    mount()
    await screen.findByRole('link', { name: /Water/ })
    const partnerCalls = server.calls.filter((c) => c.path.startsWith('/partner'))
    expect(partnerCalls.length).toBeGreaterThan(1)
    for (const c of partnerCalls) expect(c.headers['X-Partner-Unlock']).toBe('unlock-1')
  })
})

describe('Partner messages screen', () => {
  it('lists messages, marks them read, sends a message with a live count', async () => {
    const server = fakeServer(linked(), {
      messages: [{ id: 'm0', mine: false, text: 'Hi there', createdAt: '2030-01-01T09:00:00Z', readAt: null }],
    })
    const user = mount('/life/partner/messages')
    expect(await screen.findByText('Hi there')).toBeTruthy()
    await waitFor(() => expect(server.calls.some((c) => c.path === '/partner/messages/read')).toBe(true))
    expect(screen.getByText('1000 characters left')).toBeTruthy()
    const input = screen.getByLabelText('Message to Sam')
    await user.type(input, 'Hello')
    expect(screen.getByText('995 characters left')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Hello', { selector: 'p' })).toBeTruthy()
    expect(server.calls.find((c) => c.method === 'POST' && c.path === '/partner/messages')?.body).toEqual({ text: 'Hello' })
    expect((input as HTMLTextAreaElement).value).toBe('')
  })

  it('polls every 10 seconds while the page is visible, with the latest time as "after"', async () => {
    const server = fakeServer(linked(), {
      messages: [{ id: 'm0', mine: false, text: 'First', createdAt: '2030-01-01T09:00:00Z', readAt: null }],
    })
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    mount('/life/partner/messages')
    expect(await screen.findByText('First')).toBeTruthy()
    server.messages.push({ id: 'm1', mine: false, text: 'Second', createdAt: '2030-01-01T09:05:00Z', readAt: null })
    await act(async () => {
      vi.advanceTimersByTime(10_000)
    })
    expect(await screen.findByText('Second')).toBeTruthy()
    const polls = server.calls.filter((c) => c.method === 'GET' && c.path === '/partner/messages')
    expect(polls[polls.length - 1].query.get('after')).toBe('2030-01-01T09:00:00Z')

    const before = polls.length
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })
    expect(server.calls.filter((c) => c.method === 'GET' && c.path === '/partner/messages')).toHaveLength(before)
    hidden.mockRestore()
  })

  it('shows the server error and a Try again button when a message cannot be sent', async () => {
    const server = fakeServer(linked())
    const user = mount('/life/partner/messages')
    server.fail['POST /partner/messages'] = { status: 429, error: 'Too many messages. Try again later.' }
    await user.type(await screen.findByLabelText('Message to Sam'), 'Hello')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Too many messages. Try again later.')).toBeTruthy()
    delete server.fail['POST /partner/messages']
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Hello', { selector: 'p' })).toBeTruthy()
  })
})

describe('Partner tile', () => {
  it('shows the unread count on the My Life tile', async () => {
    fakeServer(linked({ unread: 3 }))
    mount('/', <HubTiles tab="life" />)
    const tile = await screen.findByRole('link', { name: /Partner/ })
    await waitFor(() => expect(tile.textContent).toMatch(/3 new/))
    expect(tile.getAttribute('href')).toBe('/life/partner')
  })

  it('shows no badge when there is nothing unread', async () => {
    const server = fakeServer(linked({ unread: 0 }))
    mount('/', <HubTiles tab="life" />)
    const tile = await screen.findByRole('link', { name: /Partner/ })
    await waitFor(() => expect(server.calls.some((c) => c.path === '/partner')).toBe(true))
    expect(tile.textContent).not.toMatch(/new/i)
  })

  it('shows no count and asks nothing while the Partner area is locked', async () => {
    const server = fakeServer(linked({ unread: 3 }))
    clearUnlock()
    mount('/', <HubTiles tab="life" />)
    const tile = await screen.findByRole('link', { name: /Partner/ })
    await new Promise((r) => setTimeout(r, 50))
    expect(tile.textContent).not.toMatch(/new/i)
    expect(server.calls.some((c) => c.path === '/partner')).toBe(false)
  })
})
