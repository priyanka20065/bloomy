import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, clearSession, subscribeSessionClear, TOKEN_KEY, USER_KEY } from '../lib/api'
import { getConnectivity, resetConnectivityForTests } from '../lib/offline/connectivity'

const response = (status = 204, body = '') =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  }) as Response

describe('api request headers', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(response())
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps calls without custom headers equivalent at the fetch boundary', async () => {
    await api('/status')

    const jsonBody = { value: 42 }
    await api('/records/example', {
      method: 'POST',
      body: jsonBody,
      query: { from: '2026-03-01', omitted: undefined },
    })

    const form = new FormData()
    form.append('purpose', 'voice_entry')
    await api('/files', { method: 'POST', body: form })

    expect(fetchMock.mock.calls).toEqual([
      [
        '/api/status',
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          body: undefined,
        },
      ],
      [
        '/api/records/example?from=2026-03-01',
        {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(jsonBody),
        },
      ],
      [
        '/api/files',
        {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body: form,
        },
      ],
    ])
  })

  it('sends custom headers alongside wrapper-managed bearer and JSON headers', async () => {
    localStorage.setItem(TOKEN_KEY, 'current-token')
    const customHeaders = {
      'X-Bloomly-UTC-Offset-Minutes': '330',
      'X-Request-Source': 'care',
    } as const

    await api('/records/medicine', {
      method: 'POST',
      body: { name: 'Example' },
      headers: customHeaders,
    })

    expect(fetchMock).toHaveBeenCalledWith('/api/records/medicine', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'X-Bloomly-UTC-Offset-Minutes': '330',
        'X-Request-Source': 'care',
        Authorization: 'Bearer current-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Example' }),
    })
    expect(customHeaders).toEqual({
      'X-Bloomly-UTC-Offset-Minutes': '330',
      'X-Request-Source': 'care',
    })
  })

  it('lets wrapper-managed headers win case-insensitively', async () => {
    localStorage.setItem(TOKEN_KEY, 'current-token')

    await api('/records/medicine', {
      method: 'POST',
      body: { name: 'Example' },
      headers: {
        accept: 'application/vnd.bloomly+json',
        AUTHORIZATION: 'Basic unsafe-override',
        'content-type': 'text/plain',
      },
    })

    expect(fetchMock).toHaveBeenCalledWith('/api/records/medicine', {
      method: 'POST',
      headers: {
        accept: 'application/vnd.bloomly+json',
        Authorization: 'Bearer current-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Example' }),
    })
  })

  it('omits every custom Content-Type for FormData so fetch can add its boundary', async () => {
    localStorage.setItem(TOKEN_KEY, 'current-token')
    const form = new FormData()
    form.append('purpose', 'vault')

    await api('/files', {
      method: 'POST',
      body: form,
      headers: {
        Authorization: 'Basic unsafe-override',
        'CONTENT-TYPE': 'multipart/form-data',
        'X-Request-Source': 'vault',
      },
    })

    expect(fetchMock).toHaveBeenCalledWith('/api/files', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'X-Request-Source': 'vault',
        Authorization: 'Bearer current-token',
      },
      body: form,
    })
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')).toBe(false)
  })

  it('reports a rejected fetch as offline and any HTTP response as online', async () => {
    resetConnectivityForTests()
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    // POST: a GET would be retried after the wake-up check (see server-wake.test.tsx).
    await expect(api('/status', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 0,
      message: 'Cannot reach the server. Please check your connection.',
    })
    expect(getConnectivity()).toBe('offline')

    fetchMock.mockResolvedValueOnce(response(500, JSON.stringify({ error: 'Server error' })))
    await expect(api('/status')).rejects.toMatchObject({ status: 500, message: 'Server error' })
    expect(getConnectivity()).toBe('online')
  })
})

describe('session clear subscriptions', () => {
  const fetchMock = vi.fn()
  const unsubscribers: Array<() => void> = []
  let previousPath = '/'

  const subscribe = (listener: () => void) => {
    const unsubscribe = subscribeSessionClear(listener)
    unsubscribers.push(unsubscribe)
    return unsubscribe
  }

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
    previousPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    window.history.replaceState(null, '', '/login')
  })

  afterEach(() => {
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe()
    window.history.replaceState(null, '', previousPath)
    vi.unstubAllGlobals()
  })

  it('emits exactly once and synchronously for each clear, then stops after unsubscribe', () => {
    localStorage.setItem(TOKEN_KEY, 'current-token')
    localStorage.setItem(USER_KEY, JSON.stringify({ id: 'user-1' }))
    const order: string[] = []
    const listener = vi.fn(() => {
      expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
      expect(localStorage.getItem(USER_KEY)).toBeNull()
      order.push('listener')
    })
    const unsubscribe = subscribe(listener)

    clearSession()
    order.push('returned')
    clearSession()
    order.push('returned')

    expect(listener).toHaveBeenCalledTimes(2)
    expect(order).toEqual(['listener', 'returned', 'listener', 'returned'])

    unsubscribe()
    unsubscribe()
    clearSession()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('notifies synchronously for a non-auth 401 before rejecting the request', async () => {
    localStorage.setItem(TOKEN_KEY, 'expired-token')
    localStorage.setItem(USER_KEY, JSON.stringify({ id: 'user-1' }))
    fetchMock.mockResolvedValue(response(401, JSON.stringify({ error: 'Session expired' })))
    let rejectionObserved = false
    const order: string[] = []
    subscribe(() => {
      expect(rejectionObserved).toBe(false)
      order.push('clear')
    })

    const request = api('/me').catch((error: unknown) => {
      rejectionObserved = true
      order.push('reject')
      throw error
    })

    await expect(request).rejects.toMatchObject({ status: 401, message: 'Session expired' })
    expect(order).toEqual(['clear', 'reject'])
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
  })

  it('does not clear or notify for an auth-endpoint 401', async () => {
    const storedUser = JSON.stringify({ id: 'user-1' })
    localStorage.setItem(TOKEN_KEY, 'current-token')
    localStorage.setItem(USER_KEY, storedUser)
    fetchMock.mockResolvedValue(response(401, JSON.stringify({ error: 'Incorrect email or password' })))
    const listener = vi.fn()
    subscribe(listener)

    await expect(
      api('/auth/login', { method: 'POST', body: { email: 'user@example.com', password: 'incorrect' } }),
    ).rejects.toMatchObject({ status: 401, message: 'Incorrect email or password' })

    expect(listener).not.toHaveBeenCalled()
    expect(localStorage.getItem(TOKEN_KEY)).toBe('current-token')
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)
  })
})
