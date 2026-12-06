import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthProvider, subscribeSessionClear, useAuth, verifyCurrentPassword } from '../lib/auth'
import { TOKEN_KEY, USER_KEY } from '../lib/api'

function SessionProbe({ onLogoutReturn }: { onLogoutReturn: () => void }) {
  const { token, user, logout } = useAuth()
  return (
    <>
      <output aria-label="Authentication state">{token && user ? 'signed in' : 'signed out'}</output>
      <button
        type="button"
        onClick={() => {
          logout()
          onLogoutReturn()
        }}
      >
        Sign out
      </button>
    </>
  )
}

describe('AuthProvider session clearing', () => {
  const unsubscribers: Array<() => void> = []

  afterEach(() => {
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe()
  })

  it('emits one synchronous clear event when the user explicitly signs out', async () => {
    const storedUser = { id: 'user-1', email: 'user@example.com', name: 'User', profile: null }
    localStorage.setItem(TOKEN_KEY, 'current-token')
    localStorage.setItem(USER_KEY, JSON.stringify(storedUser))
    const order: string[] = []
    const listener = vi.fn(() => {
      expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
      expect(localStorage.getItem(USER_KEY)).toBeNull()
      order.push('clear')
    })
    unsubscribers.push(subscribeSessionClear(listener))
    const user = userEvent.setup()

    render(
      <AuthProvider>
        <SessionProbe onLogoutReturn={() => order.push('logout returned')} />
      </AuthProvider>,
    )
    expect(screen.getByLabelText('Authentication state')).toHaveTextContent('signed in')

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(listener).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['clear', 'logout returned'])
    expect(screen.getByLabelText('Authentication state')).toHaveTextContent('signed out')
  })
})

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

describe('verifyCurrentPassword', () => {
  const fetchMock = vi.fn()
  const currentToken = 'current-session-token'
  const currentUser = { id: 'user-1', email: 'user@example.com', name: 'User', profile: null }
  const storedUser = JSON.stringify(currentUser)

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem(TOKEN_KEY, currentToken)
    localStorage.setItem(USER_KEY, storedUser)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function expectOriginalSession(rejectedToken: string, password: string) {
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)
    expect(localStorage).toHaveLength(2)
    expect(sessionStorage).toHaveLength(0)

    const persistentValues = [
      ...Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index)!)),
      ...Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.getItem(sessionStorage.key(index)!)),
    ].join('\n')
    expect(persistentValues).not.toContain(rejectedToken)
    expect(persistentValues).not.toContain(password)
  }

  it('accepts the current user, returns no token, and preserves the original session', async () => {
    const password = 'correct-password'
    const reauthenticationToken = 'discarded-reauthentication-token'
    fetchMock.mockResolvedValue(jsonResponse(200, { token: reauthenticationToken, user: currentUser }))

    await expect(verifyCurrentPassword(currentUser.email, password, currentUser.id)).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${currentToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: currentUser.email, password }),
    })
    expectOriginalSession(reauthenticationToken, password)
  })

  it('keeps reauthentication secrets and vault session state out of persistent and observable channels', async () => {
    const password = 'password-only-in-auth-request'
    const reauthenticationToken = 'discarded-token-never-persisted'
    fetchMock.mockResolvedValue(jsonResponse(200, { token: reauthenticationToken, user: currentUser }))

    const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
    const indexedDbOpen = vi.fn()
    const indexedDbDelete = vi.fn()
    const indexedDbDatabases = vi.fn()
    vi.stubGlobal('indexedDB', {
      open: indexedDbOpen,
      deleteDatabase: indexedDbDelete,
      databases: indexedDbDatabases,
    })
    const originalUrl = window.location.href
    const pushState = vi.spyOn(window.history, 'pushState')
    const replaceState = vi.spyOn(window.history, 'replaceState')
    const consoleSpies = [
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'trace').mockImplementation(() => undefined),
    ]

    await expect(verifyCurrentPassword(currentUser.email, password, currentUser.id)).resolves.toBeUndefined()

    const requests = fetchMock.mock.calls as [string, RequestInit][]
    expect(requests.map(([url]) => url)).toEqual(['/api/auth/login'])
    expect(requests.filter(([url]) => url.startsWith('/api/records/'))).toEqual([])
    expect(JSON.parse(String(requests[0][1].body))).toEqual({ email: currentUser.email, password })

    expect(storageWrite).not.toHaveBeenCalled()
    expectOriginalSession(reauthenticationToken, password)
    const persistentKeysAndValues = [localStorage, sessionStorage].flatMap((storage) =>
      Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index) ?? ''
        return [key, storage.getItem(key) ?? '']
      }).flat(),
    )
    expect(persistentKeysAndValues.join('\n')).not.toMatch(/vault|unlock/i)

    expect(indexedDbOpen).not.toHaveBeenCalled()
    expect(indexedDbDelete).not.toHaveBeenCalled()
    expect(indexedDbDatabases).not.toHaveBeenCalled()
    expect(window.location.href).toBe(originalUrl)
    expect(window.location.search).not.toContain(password)
    expect(window.location.search).not.toContain(reauthenticationToken)
    expect(pushState).not.toHaveBeenCalled()
    expect(replaceState).not.toHaveBeenCalled()
    for (const consoleSpy of consoleSpies) expect(consoleSpy).not.toHaveBeenCalled()
  })

  it('preserves the original session when the password is incorrect', async () => {
    const password = 'incorrect-password'
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Incorrect email or password' }))

    await expect(verifyCurrentPassword(currentUser.email, password, currentUser.id)).rejects.toMatchObject({
      status: 401,
      message: 'Incorrect email or password',
    })

    expectOriginalSession('unused-reauthentication-token', password)
  })

  it('rejects a different user generically and preserves the original session', async () => {
    const password = 'other-account-password'
    const reauthenticationToken = 'discarded-other-user-token'
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        token: reauthenticationToken,
        user: { ...currentUser, id: 'user-2', email: 'other@example.com' },
      }),
    )

    await expect(verifyCurrentPassword(currentUser.email, password, currentUser.id)).rejects.toMatchObject({
      status: 401,
      message: 'Incorrect email or password',
    })

    expectOriginalSession(reauthenticationToken, password)
  })
})