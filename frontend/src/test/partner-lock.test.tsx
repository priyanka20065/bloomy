/**
 * Partner password gate: set, unlock, wrong password, rate limit, forgot flow, the unlock header,
 * and when the in-memory token is dropped (423, background timeout, sign-out, expiry).
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PartnerLockGate } from '../components/partner/PartnerLockGate'
import { clearSession, TOKEN_KEY, USER_KEY } from '../lib/api'
import { BACKGROUND_LOCK_MS, clearUnlock, getUnlockToken, partnerLockApi, setUnlock } from '../lib/partnerLock'
import { partnerApi } from '../lib/partner'

interface Call {
  method: string
  path: string
  body: any
  headers: Record<string, string>
}
interface Server {
  calls: Call[]
  hasPassword: boolean
  fail: Record<string, { status: number; error: string; code?: string }>
}

const FUTURE = '2999-01-01T00:00:00Z'

function fakeServer(hasPassword: boolean): Server {
  const s: Server = { calls: [], hasPassword, fail: {} }
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://localhost').pathname.replace(/^\/api/, '')
      const method = init?.method ?? 'GET'
      const key = `${method} ${path}`
      const body = init?.body ? JSON.parse(String(init.body)) : null
      s.calls.push({ method, path, body, headers: (init?.headers ?? {}) as Record<string, string> })
      const fail = s.fail[key]
      if (fail) return json({ error: fail.error, ...(fail.code ? { code: fail.code } : {}) }, fail.status)
      if (key === 'GET /partner/lock') return json({ hasPassword: s.hasPassword })
      if (key === 'POST /partner/lock') return json({ token: 'tok-set', expiresAt: FUTURE }, 201)
      if (key === 'POST /partner/lock/unlock') return json({ token: 'tok-unlock', expiresAt: FUTURE })
      if (key === 'POST /partner/lock/reset') return json({ token: 'tok-reset', expiresAt: FUTURE })
      if (key === 'GET /partner') return json({ linked: false })
      return json({ error: 'nope' }, 404)
    }),
  )
  return s
}

function mount() {
  render(
    <MemoryRouter initialEntries={['/life/partner']}>
      <Routes>
        <Route element={<PartnerLockGate />}>
          <Route path="/life/partner" element={<p>Inside Partner</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, 'session')
  localStorage.setItem(USER_KEY, JSON.stringify({ id: '1', email: 'e@b.co', name: 'E' }))
  clearUnlock()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearUnlock()
  localStorage.clear()
})

describe('Partner lock: first time', () => {
  it('asks to set a password, checks length and match, then opens the area', async () => {
    const server = fakeServer(false)
    const user = mount()
    expect(await screen.findByRole('heading', { name: 'Set your Partner password' })).toBeTruthy()
    expect(screen.getByText(/different from the password you use to sign in to the app/)).toBeTruthy()
    await user.type(screen.getByLabelText('Partner password'), 'abc')
    await user.type(screen.getByLabelText('Confirm Partner password'), 'abc')
    await user.click(screen.getByRole('button', { name: 'Set Partner password' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Use 4 to 64 characters.')
    expect(server.calls.some((c) => c.method === 'POST')).toBe(false)

    await user.type(screen.getByLabelText('Partner password'), 'd')
    await user.click(screen.getByRole('button', { name: 'Set Partner password' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The two passwords do not match.')

    await user.type(screen.getByLabelText('Confirm Partner password'), 'd')
    await user.click(screen.getByRole('button', { name: 'Set Partner password' }))
    expect(await screen.findByText('Inside Partner')).toBeTruthy()
    expect(server.calls.find((c) => c.method === 'POST' && c.path === '/partner/lock')?.body).toEqual({ password: 'abcd' })
    expect(getUnlockToken()).toBe('tok-set')
  })

  it('shows the server message when the password equals the account password', async () => {
    const server = fakeServer(false)
    server.fail['POST /partner/lock'] = { status: 400, error: 'x', code: 'same_as_account_password' }
    const user = mount()
    await user.type(await screen.findByLabelText('Partner password'), 'samepw')
    await user.type(screen.getByLabelText('Confirm Partner password'), 'samepw')
    await user.click(screen.getByRole('button', { name: 'Set Partner password' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/different/)
    expect(getUnlockToken()).toBeNull()
  })

  it('has a show/hide toggle for the password', async () => {
    fakeServer(false)
    const user = mount()
    const field = (await screen.findByLabelText('Partner password')) as HTMLInputElement
    expect(field.type).toBe('password')
    await user.click(screen.getByRole('button', { name: 'Show Partner password' }))
    expect(field.type).toBe('text')
    await user.click(screen.getByRole('button', { name: 'Hide Partner password' }))
    expect(field.type).toBe('password')
  })
})

describe('Partner lock: unlocking', () => {
  it('opens the area with the right password and sends the unlock header afterwards', async () => {
    const server = fakeServer(true)
    const user = mount()
    expect(await screen.findByRole('heading', { name: 'Enter your Partner password' })).toBeTruthy()
    await user.type(screen.getByLabelText('Partner password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText('Inside Partner')).toBeTruthy()
    expect(server.calls.find((c) => c.path === '/partner/lock/unlock')?.body).toEqual({ password: 'secret1' })
    // Lock endpoints carry no unlock header; every other partner call does.
    expect(server.calls.find((c) => c.path === '/partner/lock/unlock')?.headers['X-Partner-Unlock']).toBeUndefined()
    await partnerApi.get()
    expect(server.calls.filter((c) => c.path === '/partner').pop()?.headers['X-Partner-Unlock']).toBe('tok-unlock')
  })

  it('shows an error for a wrong password and keeps the session', async () => {
    const server = fakeServer(true)
    server.fail['POST /partner/lock/unlock'] = { status: 401, error: 'Wrong password', code: 'wrong_partner_password' }
    const user = mount()
    await user.type(await screen.findByLabelText('Partner password'), 'nope1')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That Partner password is not right.')
    expect(localStorage.getItem(TOKEN_KEY)).toBe('session')
    expect(screen.queryByText('Inside Partner')).toBeNull()
    expect((screen.getByLabelText('Partner password') as HTMLInputElement).value).toBe('')
  })

  it('shows the wait message after too many attempts', async () => {
    const server = fakeServer(true)
    server.fail['POST /partner/lock/unlock'] = { status: 429, error: 'Too many', code: 'too_many_attempts' }
    const user = mount()
    await user.type(await screen.findByLabelText('Partner password'), 'whatever')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many tries.*15 minutes/)
  })
})

describe('Partner lock: forgot password', () => {
  it('explains the reset, asks for both passwords, confirms in a dialog, then resets', async () => {
    const server = fakeServer(true)
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
    expect(await screen.findByText(/deletes all messages, photos and audio/)).toBeTruthy()
    await user.type(screen.getByLabelText('Account password'), 'account-pw')
    await user.type(screen.getByLabelText('New Partner password'), 'brandnew')
    await user.click(screen.getByRole('button', { name: 'Reset Partner password' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(server.calls.some((c) => c.path === '/partner/lock/reset')).toBe(false)
    await user.click(within(dialog).getByRole('button', { name: 'Keep my messages' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.calls.some((c) => c.path === '/partner/lock/reset')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Reset Partner password' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete messages and reset' }))
    expect(await screen.findByText('Inside Partner')).toBeTruthy()
    expect(server.calls.find((c) => c.path === '/partner/lock/reset')?.body).toEqual({ accountPassword: 'account-pw', next: 'brandnew' })
    expect(getUnlockToken()).toBe('tok-reset')
  })

  it('shows a wrong account password in the dialog without signing out', async () => {
    const server = fakeServer(true)
    server.fail['POST /partner/lock/reset'] = { status: 401, error: 'Wrong', code: 'wrong_account_password' }
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Forgot password?' }))
    await user.type(screen.getByLabelText('Account password'), 'bad')
    await user.type(screen.getByLabelText('New Partner password'), 'brandnew')
    await user.click(screen.getByRole('button', { name: 'Reset Partner password' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete messages and reset' }))
    expect(await within(await screen.findByRole('alertdialog')).findByText('That account password is not right.')).toBeTruthy()
    expect(localStorage.getItem(TOKEN_KEY)).toBe('session')
    expect(getUnlockToken()).toBeNull()
  })
})

describe('Partner lock: when the token is dropped', () => {
  it('returns to the lock screen on a 423 answer', async () => {
    const server = fakeServer(true)
    const user = mount()
    await user.type(await screen.findByLabelText('Partner password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText('Inside Partner')
    server.fail['GET /partner'] = { status: 423, error: 'Locked', code: 'partner_locked' }
    await act(async () => {
      await partnerApi.get().catch(() => undefined)
    })
    expect(getUnlockToken()).toBeNull()
    expect(await screen.findByRole('heading', { name: 'Enter your Partner password' })).toBeTruthy()
    expect(screen.queryByText('Inside Partner')).toBeNull()
  })

  it('drops the token after more than two minutes in the background, not after a short one', async () => {
    fakeServer(true)
    setUnlock({ token: 'tok', expiresAt: FUTURE })
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const state = vi.spyOn(document, 'visibilityState', 'get')
    const flip = (v: 'hidden' | 'visible') => {
      state.mockReturnValue(v)
      document.dispatchEvent(new Event('visibilitychange'))
    }
    flip('hidden')
    now += BACKGROUND_LOCK_MS - 1000
    flip('visible')
    expect(getUnlockToken()).toBe('tok')
    flip('hidden')
    now += BACKGROUND_LOCK_MS + 1000
    flip('visible')
    expect(getUnlockToken()).toBeNull()
  })

  it('drops the token on sign-out', () => {
    setUnlock({ token: 'tok', expiresAt: FUTURE })
    clearSession('signout')
    expect(getUnlockToken()).toBeNull()
  })

  it('drops the token when it expires', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    setUnlock({ token: 'tok', expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString() })
    expect(getUnlockToken()).toBe('tok')
    vi.advanceTimersByTime(14 * 60 * 1000)
    expect(getUnlockToken()).toBe('tok')
    vi.advanceTimersByTime(2 * 60 * 1000)
    expect(getUnlockToken()).toBeNull()
  })

  it('does not keep a token that is already expired', () => {
    setUnlock({ token: 'tok', expiresAt: '2000-01-01T00:00:00Z' })
    expect(getUnlockToken()).toBeNull()
  })

  it('lock now asks the server and always drops the local token', async () => {
    const server = fakeServer(true)
    server.fail['POST /partner/lock/lock'] = { status: 500, error: 'boom' }
    setUnlock({ token: 'tok', expiresAt: FUTURE })
    await partnerLockApi.lock().catch(() => undefined)
    expect(getUnlockToken()).toBeNull()
    expect(server.calls.find((c) => c.path === '/partner/lock/lock')?.headers['X-Partner-Unlock']).toBe('tok')
  })

  it('never writes the token or a password to storage', async () => {
    fakeServer(true)
    const user = mount()
    await user.type(await screen.findByLabelText('Partner password'), 'secret1')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText('Inside Partner')
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
    expect(stored).not.toContain('tok-unlock')
    expect(stored).not.toContain('secret1')
  })
})

describe('Partner lock: file downloads', () => {
  it('sends the unlock header when downloading a partner file', async () => {
    const calls: Record<string, string>[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init?: RequestInit) => {
        calls.push((init?.headers ?? {}) as Record<string, string>)
        return new Response('bytes', { status: 200 })
      }),
    )
    setUnlock({ token: 'tok-file', expiresAt: FUTURE })
    const { filesApi } = await import('../lib/filesApi')
    await filesApi.download('f1', '/partner/files')
    await filesApi.download('f2')
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0]['X-Partner-Unlock']).toBe('tok-file')
    expect(calls[1]['X-Partner-Unlock']).toBeUndefined()
  })
})
