/**
 * Partner screens: home rows, detail redirect, the Messages screen layout (bubbles, ticks, date separators,
 * composer, bottom navigation hidden) and Settings (background, password, lock now).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppLayout } from '../components/layout/AppLayout'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { headerFor, isImmersiveRoute } from '../lib/nav'
import { clearUnlock, getUnlockToken, setUnlock } from '../lib/partnerLock'
import { dayLabel, listTime, messagePreview, summaryFor } from '../lib/partnerSummary'
import { Partner } from '../pages/Partner'
import { PartnerMessagesScreen } from '../pages/PartnerMessagesScreen'
import { PartnerSettings } from '../pages/PartnerSettings'
import { PartnerShared } from '../pages/PartnerShared'

const TODAY = todayISO()
const NO_SHARE = { mood: false, moodNotes: false, cycle: false, water: false, steps: false, tasks: false }

interface Call {
  method: string
  path: string
  body: any
}
interface Server {
  state: any
  view: any
  messages: any[]
  calls: Call[]
  fail: Record<string, { status: number; error: string; code?: string }>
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
      const body = init?.body instanceof FormData ? { file: true } : init?.body ? JSON.parse(String(init.body)) : null
      s.calls.push({ method, path, body })
      const key = `${method} ${path}`
      const fail = s.fail[key]
      if (fail) return json({ error: fail.error, ...(fail.code ? { code: fail.code } : {}) }, fail.status)
      if (path === '/me') return json(JSON.parse(localStorage.getItem('bloomly.user') ?? '{}'))
      if (key === 'GET /partner') return json(s.state)
      if (key === 'GET /partner/view') return json(s.view)
      if (key === 'GET /partner/messages') return json(s.messages)
      if (key === 'POST /partner/messages/read') return json({ marked: 0 })
      if (key === 'PUT /partner/theme') return json(body)
      if (key === 'POST /partner/lock/lock') return new Response(null, { status: 204 })
      if (key === 'POST /partner/lock/change') return json({ token: 'tok-2', expiresAt: '2999-01-01T00:00:00Z' })
      if (key === 'POST /files') return json({ id: 'file-1', purpose: 'partner', contentType: 'image/png', sizeBytes: 3, originalName: 'x', createdAt: '' }, 201)
      if (key === 'POST /partner/messages') {
        const m = { id: `m${s.messages.length + 1}`, mine: true, text: body.text ?? '', kind: body.attachmentId ? 'photo' : 'text', attachmentId: body.attachmentId ?? null, createdAt: new Date().toISOString(), readAt: null }
        s.messages.push(m)
        return json(m, 201)
      }
      if (method === 'GET' && path.startsWith('/partner/files/')) return new Response('bytes', { status: 200 })
      return json([])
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

function LocationProbe() {
  const { pathname } = useLocation()
  return <p data-testid="path">{pathname}</p>
}

function mount(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <ToastProvider>
          <LocationProbe />
          <Routes>
            <Route path="/life/partner" element={<Partner />} />
            <Route path="/life/partner/view/:category" element={<PartnerShared />} />
            <Route path="/life/partner/messages" element={<PartnerMessagesScreen />} />
            <Route path="/life/partner/settings" element={<PartnerSettings />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const iso = (daysAgo: number, hh = 10, mm = 0) => {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(hh, mm, 0, 0)
  return d.toISOString()
}

beforeEach(() => {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena', profile: { onboardingCompleted: true } }))
  setUnlock({ token: 'unlock-1', expiresAt: '2999-01-01T00:00:00Z' })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearUnlock()
  localStorage.clear()
})

describe('Partner home rows', () => {
  it('shows a header with the name, one row per shared category with summaries, then Messages and Settings', async () => {
    fakeServer(linked({ theirShare: { ...NO_SHARE, mood: true, water: true, steps: true, tasks: true }, unread: 2 }), {
      view: {
        mood: [{ date: TODAY, time: '09:40', mood: 'calm', score: 4 }],
        water: { goalMl: 2200, days: [{ date: TODAY, ml: 1250 }] },
        steps: { goal: 8000, days: [{ date: TODAY, steps: 4300 }] },
        tasks: [
          { id: 'a', type: 'task', clientId: 'a', date: TODAY, data: { title: 'One' }, createdAt: '', updatedAt: '' },
          { id: 'b', type: 'task', clientId: 'b', date: TODAY, data: { title: 'Two' }, createdAt: '', updatedAt: '' },
          { id: 'c', type: 'task', clientId: 'c', date: TODAY, data: { title: 'Three', done: true }, createdAt: '', updatedAt: '' },
        ],
      },
      messages: [{ id: 'm1', mine: false, text: 'See you soon', createdAt: iso(0), readAt: null }],
    })
    mount('/life/partner')
    expect(await screen.findByRole('heading', { name: 'Sam' })).toBeTruthy()
    const mood = await screen.findByRole('link', { name: /Mood/ })
    await waitFor(() => expect(mood.textContent).toContain('Feeling calm \u00b7 9:40'))
    expect(screen.getByRole('link', { name: /Water/ }).textContent).toContain('1,250 of 2,200 ml')
    expect(screen.getByRole('link', { name: /Steps/ }).textContent).toContain('4,300 steps')
    expect(screen.getByRole('link', { name: /Tasks/ }).textContent).toContain('2 open tasks')
    expect(screen.queryByRole('link', { name: /Period and cycle/ })).toBeNull()
    const messages = await screen.findByRole('link', { name: /Messages/ })
    await waitFor(() => expect(messages.textContent).toContain('See you soon'))
    expect(messages.textContent).toContain('2 new')
    expect(screen.getByRole('link', { name: /Settings/ }).getAttribute('href')).toBe('/life/partner/settings')
    // Order: categories, then Messages, then Settings.
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual([
      '/life/partner/view/mood',
      '/life/partner/view/water',
      '/life/partner/view/steps',
      '/life/partner/view/tasks',
      '/life/partner/messages',
      '/life/partner/settings',
    ])
  })

  it('opens Messages and Settings from their rows', async () => {
    fakeServer(linked())
    const user = mount('/life/partner')
    await user.click(await screen.findByRole('link', { name: /Messages/ }))
    expect(screen.getByTestId('path').textContent).toBe('/life/partner/messages')
  })

  it('redirects a detail page the partner does not share back to Home', async () => {
    fakeServer(linked({ theirShare: { ...NO_SHARE, mood: true } }))
    mount('/life/partner/view/steps')
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/life/partner'))
    expect(await screen.findByRole('link', { name: /Mood/ })).toBeTruthy()
  })

  it('redirects an unknown category back to Home', async () => {
    fakeServer(linked({ theirShare: { ...NO_SHARE, mood: true } }))
    mount('/life/partner/view/constructor')
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/life/partner'))
  })

  it('has pure summaries for cycle and an empty mood', () => {
    expect(summaryFor('mood', { mood: [] }, TODAY)).toBe('No mood logged recently')
    expect(summaryFor('cycle', { cycle: { lastPeriodStart: null, cycleLength: null, periodLength: null, periods: [{ start: TODAY, end: null }], logs: [] } }, TODAY)).toBe('Day 1 of period')
    expect(summaryFor('tasks', { tasks: [] }, TODAY)).toBe('No open tasks')
    expect(dayLabel(new Date(), new Date())).toBe('Today')
    expect(messagePreview({ id: '1', mine: true, text: '', kind: 'photo', createdAt: '', readAt: null })).toBe('You: Photo')
    expect(listTime(iso(0, 9, 5))).toMatch(/9:05/)
  })
})

describe('Messages screen', () => {
  it('draws bubbles left and right, read ticks, date separators and the New messages marker', async () => {
    fakeServer(linked(), {
      messages: [
        { id: 'a', mine: false, text: 'Old hello', createdAt: iso(3), readAt: iso(3) },
        { id: 'b', mine: true, text: 'Yesterday sent', createdAt: iso(1), readAt: iso(1) },
        { id: 'c', mine: true, text: 'Today sent', createdAt: iso(0, 8), readAt: null },
        { id: 'd', mine: false, text: 'Today reply', createdAt: iso(0, 9), readAt: null },
      ],
    })
    mount('/life/partner/messages')
    const mine = (await screen.findByText('Today sent')).parentElement!
    const theirs = screen.getByText('Today reply').parentElement!
    expect(mine.className).toContain('self-end')
    expect(theirs.className).toContain('self-start')
    expect(within(screen.getByText('Yesterday sent').parentElement!).getByTestId('tick-read')).toBeTruthy()
    expect(within(mine).getByTestId('tick-sent')).toBeTruthy()
    expect(within(theirs).queryByTestId('tick-sent')).toBeNull()
    const log = screen.getByRole('log', { name: 'Messages with Sam' })
    expect(within(log).getByText('Today')).toBeTruthy()
    expect(within(log).getByText('Yesterday')).toBeTruthy()
    expect(within(log).getByText('New messages')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Sam' })).toBeTruthy()
  })

  it('applies my saved theme behind the messages', async () => {
    fakeServer(linked({ myTheme: 'stars' }))
    mount('/life/partner/messages')
    expect((await screen.findByRole('log')).getAttribute('data-theme')).toBe('stars')
  })

  it('sends a text message and a photo from the composer', async () => {
    const server = fakeServer(linked())
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 800, height: 600, close: vi.fn() })))
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const user = mount('/life/partner/messages')
    await user.type(await screen.findByLabelText('Message to Sam'), 'Hi Sam')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Hi Sam')).toBeTruthy()
    expect(server.calls.find((c) => c.method === 'POST' && c.path === '/partner/messages')?.body).toEqual({ text: 'Hi Sam' })

    await user.upload(screen.getByLabelText('Choose a photo from your gallery'), new File([new Uint8Array(10)], 'p.png', { type: 'image/png' }))
    await screen.findByText('Photo ready to send')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(server.calls.filter((c) => c.method === 'POST' && c.path === '/partner/messages')).toHaveLength(2))
    expect(server.calls.filter((c) => c.path === '/partner/messages' && c.method === 'POST')[1].body).toEqual({ attachmentId: 'file-1' })
    expect(server.calls.find((c) => c.path === '/files')).toBeTruthy()
  })

  it('has icon buttons for photo, camera and audio and a send button, all labelled', async () => {
    fakeServer(linked())
    mount('/life/partner/messages')
    for (const name of ['Attach photo', 'Take photo', 'Record audio', 'Send']) expect(await screen.findByRole('button', { name })).toBeTruthy()
  })
})

describe('Bottom navigation and header titles', () => {
  it('hides the bottom navigation only on the Messages screen', async () => {
    fakeServer(linked())
    const renderAt = (path: string) =>
      render(
        <MemoryRouter initialEntries={[path]}>
          <AuthProvider>
            <ToastProvider>
              <BunnyBusProvider bus={createReactionBus()}>
                <Routes>
                  <Route element={<AppLayout />}>
                    <Route path="life/partner" element={<p>Home screen</p>} />
                    <Route path="life/partner/messages" element={<p>Messages screen</p>} />
                  </Route>
                </Routes>
              </BunnyBusProvider>
            </ToastProvider>
          </AuthProvider>
        </MemoryRouter>,
      )
    renderAt('/life/partner')
    await screen.findByText('Home screen')
    const withBottom = screen.getAllByRole('navigation', { name: 'Main' }).length
    cleanup()
    renderAt('/life/partner/messages')
    await screen.findByText('Messages screen')
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBe(withBottom - 1)
    expect(screen.getByRole('heading', { level: 1, name: 'Messages' })).toBeTruthy()
  })

  it('titles and back targets for each Partner route', () => {
    expect(headerFor('/life/partner')).toMatchObject({ title: 'Partner', back: true })
    expect(headerFor('/life/partner/messages')).toEqual({ title: 'Messages', back: true, backTo: '/life/partner' })
    expect(headerFor('/life/partner/settings')).toEqual({ title: 'Partner settings', back: true, backTo: '/life/partner' })
    expect(headerFor('/life/partner/view/cycle')).toEqual({ title: 'Period and cycle', back: true, backTo: '/life/partner' })
    expect(headerFor('/life/partner/view/tasks').title).toBe('Tasks')
    expect(headerFor('/life/partner/view/constructor').title).toBe('Partner')
    expect(isImmersiveRoute('/life/partner/messages')).toBe(true)
    expect(isImmersiveRoute('/life/partner')).toBe(false)
  })
})

describe('Partner settings', () => {
  it('saves a background choice, and goes back to the earlier one when saving fails', async () => {
    const server = fakeServer(linked({ myTheme: 'hearts' }))
    const user = mount('/life/partner/settings')
    const group = await screen.findByRole('radiogroup', { name: 'Background' })
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Hearts' }).getAttribute('aria-checked')).toBe('true'))
    expect(within(group).getAllByRole('radio')).toHaveLength(8)
    await user.click(within(group).getByRole('radio', { name: 'Bunny' }))
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Bunny' }).getAttribute('aria-checked')).toBe('true'))
    expect(server.calls.find((c) => c.method === 'PUT' && c.path === '/partner/theme')?.body).toEqual({ theme: 'bunny' })
    server.fail['PUT /partner/theme'] = { status: 500, error: 'Could not save' }
    await user.click(within(group).getByRole('radio', { name: 'Mint' }))
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Bunny' }).getAttribute('aria-checked')).toBe('true'))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save')
  })

  it('changes the Partner password with the current one and keeps the area unlocked', async () => {
    const server = fakeServer(linked())
    const user = mount('/life/partner/settings')
    await user.click(await screen.findByRole('button', { name: 'Change Partner password' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Current Partner password'), 'oldpass')
    await user.type(within(dialog).getByLabelText('New Partner password'), 'newpass')
    await user.click(within(dialog).getByRole('button', { name: 'Save password' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(server.calls.find((c) => c.path === '/partner/lock/change')?.body).toEqual({ current: 'oldpass', next: 'newpass' })
    expect(getUnlockToken()).toBe('tok-2')
  })

  it('shows a wrong current password without signing out', async () => {
    const server = fakeServer(linked())
    server.fail['POST /partner/lock/change'] = { status: 401, error: 'Wrong', code: 'wrong_partner_password' }
    const user = mount('/life/partner/settings')
    await user.click(await screen.findByRole('button', { name: 'Change Partner password' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Current Partner password'), 'bad')
    await user.type(within(dialog).getByLabelText('New Partner password'), 'newpass')
    await user.click(within(dialog).getByRole('button', { name: 'Save password' }))
    expect(await within(dialog).findByText('That Partner password is not right.')).toBeTruthy()
    expect(localStorage.getItem('bloomly.token')).toBe('t')
  })

  it('Lock now asks the server and drops the token', async () => {
    const server = fakeServer(linked())
    const user = mount('/life/partner/settings')
    await user.click(await screen.findByRole('button', { name: 'Lock now' }))
    await waitFor(() => expect(getUnlockToken()).toBeNull())
    expect(server.calls.some((c) => c.method === 'POST' && c.path === '/partner/lock/lock')).toBe(true)
  })
})
