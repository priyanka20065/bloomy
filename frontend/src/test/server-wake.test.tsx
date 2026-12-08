import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, TOKEN_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { getConnectivity, resetConnectivityForTests } from '../lib/offline/connectivity'
import { isGatewayError, isWakeError, resetServerWakeForTests, wakeServer } from '../lib/serverWake'
import { Login } from '../pages/Login'
import { Register } from '../pages/Register'

const FRIENDLY = 'Bloomly is taking longer than usual to wake up. Please try again in a moment.'
const NOTICE = 'Waking up Bloomly. This can take up to a minute the first time.'

const reply = (status: number, body: unknown = '') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const authBody = { token: 'tok', user: { id: 'u1', email: 'a@b.co', name: 'Ann', profile: null } }

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
function stubFetch(handler: Handler) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => handler(String(url), init))
  vi.stubGlobal('fetch', mock)
  return mock
}
const callsTo = (mock: ReturnType<typeof stubFetch>, path: string) => mock.mock.calls.filter(([u]) => u === path)

beforeEach(() => {
  vi.useFakeTimers()
  resetServerWakeForTests()
  resetConnectivityForTests()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('wakeServer', () => {
  it('classifies gateway statuses', () => {
    expect([502, 503, 504].every(isGatewayError)).toBe(true)
    expect([200, 401, 500].some(isGatewayError)).toBe(false)
  })

  it('shares one in-flight promise and resolves true once health answers 200', async () => {
    const mock = stubFetch(() => reply(200, { status: 'ok' }))
    const first = wakeServer()
    const second = wakeServer()
    expect(second).toBe(first)
    await expect(first).resolves.toBe(true)
    expect(callsTo(mock, '/api/health')).toHaveLength(1)
    expect((mock.mock.calls[0][1] as RequestInit).headers).toEqual({ Accept: 'application/json' })
  })

  it('polls every 3 s through gateway errors and network errors until 200', async () => {
    let n = 0
    const mock = stubFetch(() => {
      n++
      if (n === 1) throw new TypeError('network')
      return n < 4 ? reply(504) : reply(200)
    })
    const promise = wakeServer()
    await vi.advanceTimersByTimeAsync(0)
    expect(mock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(mock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(mock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(6_000)
    await expect(promise).resolves.toBe(true)
    expect(mock).toHaveBeenCalledTimes(4)
  })

  it('gives up with false after 90 s', async () => {
    const mock = stubFetch(() => reply(503))
    const promise = wakeServer()
    await vi.advanceTimersByTimeAsync(89_000)
    let settled = false
    void promise.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(promise).resolves.toBe(false)
    expect(mock.mock.calls.length).toBeLessThanOrEqual(31)
    // A later call starts a fresh wake.
    stubFetch(() => reply(200))
    await expect(wakeServer()).resolves.toBe(true)
  })
})

describe('api() gateway retry', () => {
  it('retries a GET after a 504, waking the server between attempts, then succeeds', async () => {
    let status504 = true
    const mock = stubFetch((url) => {
      if (url === '/api/health') return reply(200)
      if (status504) {
        status504 = false
        return reply(504, 'Gateway Timeout')
      }
      return reply(200, { ok: 1 })
    })
    await expect(api('/things')).resolves.toEqual({ ok: 1 })
    expect(callsTo(mock, '/api/things')).toHaveLength(2)
    expect(callsTo(mock, '/api/health')).toHaveLength(1)
    // A 504 is an HTTP response from a reachable server, so the device is not offline.
    expect(getConnectivity()).toBe('online')
  })

  it('stops after 3 retries and surfaces the friendly message', async () => {
    const mock = stubFetch((url) => (url === '/api/health' ? reply(200) : reply(504, 'Gateway Timeout')))
    const err = await api('/things').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(504)
    expect((err as ApiError).message).toBe(FRIENDLY)
    expect(callsTo(mock, '/api/things')).toHaveLength(4)
  })

  it('retries a GET after a network failure when the health check answers, and fails fast when it does not', async () => {
    let first = true
    const mock = stubFetch((url) => {
      if (url === '/api/health') return reply(200)
      if (first) {
        first = false
        throw new TypeError('Failed to fetch')
      }
      return reply(200, { ok: 2 })
    })
    await expect(api('/things')).resolves.toEqual({ ok: 2 })
    expect(callsTo(mock, '/api/things')).toHaveLength(2)

    const down = stubFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    await expect(api('/things')).rejects.toMatchObject({ status: 0 })
    expect(callsTo(down, '/api/things')).toHaveLength(1)
    expect(getConnectivity()).toBe('offline')
  })

  it('does not retry a GET whose 503 carries the backend\'s own JSON error', async () => {
    const mock = stubFetch(() => reply(503, { error: 'AI is off', code: 'ai_disabled' }))
    await expect(api('/ai/status')).rejects.toMatchObject({ status: 503, message: 'AI is off' })
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('does not retry a POST automatically', async () => {
    const mock = stubFetch(() => reply(504, 'Gateway Timeout'))
    await expect(api('/things', { method: 'POST', body: { a: 1 } })).rejects.toMatchObject({ status: 504, message: FRIENDLY })
    expect(mock).toHaveBeenCalledTimes(1)
  })
})

describe('AI endpoints (POST)', () => {
  it.each([502, 503, 504])('never auto-retries and shows the friendly message for a bare %i', async (status) => {
    const { aiApi } = await import('../lib/aiApi')
    const mock = stubFetch(() => reply(status, 'upstream raw text'))
    const calls = [
      aiApi.chat({ message: 'hi' } as never),
      aiApi.foodScan(new Blob(['x'], { type: 'image/jpeg' })),
      aiApi.transcribe(new Blob(['x'], { type: 'audio/webm' }), 'voice.webm'),
    ]
    for (const call of calls) {
      const err = await call.catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).message).toBe(FRIENDLY)
      expect(isWakeError(err)).toBe(true)
    }
    expect(mock).toHaveBeenCalledTimes(3)
    expect(callsTo(mock, '/api/health')).toHaveLength(0)
  })

  it('keeps the backend message and code for a 503 ai_disabled reply', async () => {
    const { aiApi } = await import('../lib/aiApi')
    stubFetch(() => reply(503, { error: 'AI is off', code: 'ai_disabled' }))
    const err = await aiApi.chat({ message: 'hi' } as never).catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 503, code: 'ai_disabled', message: 'AI is off' })
    expect(isWakeError(err)).toBe(false)
  })
})

function renderPage(ui: ReactNode) {
  return render(
    <MemoryRouter>
      <AuthProvider>{ui}</AuthProvider>
    </MemoryRouter>,
  )
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe('Login', () => {
  function fill() {
    type('Email', 'a@b.co')
    type('Password', 'secret123')
  }

  it('retries the login once after a gateway error', async () => {
    let logins = 0
    const mock = stubFetch((url) => {
      if (url === '/api/health') return reply(200)
      logins++
      return logins === 1 ? reply(504, 'Gateway Timeout') : reply(200, authBody)
    })
    renderPage(<Login />)
    fill()
    click('Sign in')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(callsTo(mock, '/api/auth/login')).toHaveLength(2)
    expect(localStorage.getItem(TOKEN_KEY)).toBe('tok')
  })

  it('shows the wake status line only after 1.5 s and keeps the entered values on failure', async () => {
    let healthy = false
    const mock = stubFetch((url) => {
      if (url === '/api/health') return healthy ? reply(200) : reply(504)
      return reply(504, 'Gateway Timeout')
    })
    renderPage(<Login />)
    fill()
    click('Sign in')
    await act(() => vi.advanceTimersByTimeAsync(1_400))
    expect(screen.queryByText(NOTICE)).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    healthy = true
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByText(NOTICE)).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent(FRIENDLY)
    expect(screen.queryByText(/Request failed/)).toBeNull()
    expect(screen.getByLabelText('Email')).toHaveValue('a@b.co')
    expect(screen.getByLabelText('Password')).toHaveValue('secret123')
    expect(callsTo(mock, '/api/auth/login')).toHaveLength(2)
  })

  it('does not show the status line when the server answers at once', async () => {
    stubFetch((url) => (url === '/api/health' ? reply(200) : reply(401, { error: 'Incorrect email or password' })))
    renderPage(<Login />)
    fill()
    click('Sign in')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByText(NOTICE)).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect email or password')
  })
})

describe('Register', () => {
  function fill() {
    type('Name', 'Ann')
    type('Email', 'a@b.co')
    type('Password', 'secret123')
  }

  it('signs in instead of resending after a gateway error when the account was created', async () => {
    const mock = stubFetch((url) => {
      if (url === '/api/health') return reply(200)
      if (url === '/api/auth/register') return reply(504, 'Gateway Timeout')
      return reply(200, authBody)
    })
    renderPage(<Register />)
    fill()
    click('Create account')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(callsTo(mock, '/api/auth/register')).toHaveLength(1)
    expect(callsTo(mock, '/api/auth/login')).toHaveLength(1)
    expect(localStorage.getItem(TOKEN_KEY)).toBe('tok')
  })

  it('resends the registration once when the sign-in check fails, and shows a 409 normally', async () => {
    let registers = 0
    const mock = stubFetch((url) => {
      if (url === '/api/health') return reply(200)
      if (url === '/api/auth/register') {
        registers++
        return registers === 1 ? reply(504, 'Gateway Timeout') : reply(409, { error: 'That email is already registered' })
      }
      return reply(401, { error: 'Incorrect email or password' })
    })
    renderPage(<Register />)
    fill()
    click('Create account')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(callsTo(mock, '/api/auth/register')).toHaveLength(2)
    expect(screen.getByRole('alert')).toHaveTextContent('That email is already registered')
    expect(screen.getByLabelText('Name')).toHaveValue('Ann')
    expect(screen.getByLabelText('Email')).toHaveValue('a@b.co')
  })
})
