import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { filesApi } from '../lib/filesApi'
import {
  VAULT_UNLOCK_ERROR,
  useVaultGate,
} from '../lib/hooks/useVaultGate'
import { records } from '../lib/records'

const currentToken = 'current-session-token'
const currentUser: User = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  profile: null,
}
const storedUser = JSON.stringify(currentUser)
const protectedFileId = '11111111-1111-4111-8111-111111111111'
const protectedTitle = 'Passport renewal'
const protectedFilename = 'private-passport.pdf'
const protectedTag = 'identity-original'
const fetchMock = vi.fn()

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

const blobResponse = () =>
  ({
    ok: true,
    status: 200,
    blob: async () => new Blob(['private bytes'], { type: 'application/pdf' }),
  }) as Response

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>
}

function seedMainSession() {
  localStorage.setItem(TOKEN_KEY, currentToken)
  localStorage.setItem(USER_KEY, storedUser)
}

function mountGate() {
  seedMainSession()
  return renderHook(() => useVaultGate(), { wrapper })
}

function persistentText() {
  return [localStorage, sessionStorage]
    .flatMap((storage) =>
      Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index) ?? ''
        return [key, storage.getItem(key) ?? '']
      }).flat(),
    )
    .join('\n')
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

type ProtectedRequestKind = 'records' | 'metadata' | 'upload' | 'download'

function protectedRequestKind(input: RequestInfo | URL, init?: RequestInit): ProtectedRequestKind | null {
  const url = new URL(requestUrl(input), 'http://localhost')
  if (url.pathname.startsWith('/api/records/vault_item')) return 'records'
  if (url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') return 'metadata'
  if (
    url.pathname === '/api/files'
    && init?.body instanceof FormData
    && init.body.get('purpose') === 'vault'
  ) return 'upload'
  if (url.pathname.startsWith('/api/files/')) return 'download'
  return null
}

function protectedRequests(): ProtectedRequestKind[] {
  return fetchMock.mock.calls.flatMap(([input, init]) => {
    const kind = protectedRequestKind(input as RequestInfo | URL, init as RequestInit | undefined)
    return kind === null ? [] : [kind]
  })
}

function useProtectedVaultProbe(onMount: () => void) {
  useEffect(() => {
    onMount()
    void records.list('vault_item')
    void filesApi.list('vault')
  }, [onMount])
}

function ProtectedVaultHarness({ onMount }: { onMount: () => void }) {
  useProtectedVaultProbe(onMount)

  return (
    <section aria-label="Protected vault content">
      <h2>{protectedTitle}</h2>
      <p>1 private document</p>
      <p>Category: identity</p>
      <p>File: {protectedFilename}</p>
      <p>Tag: {protectedTag}</p>
      <button type="button" onClick={() => void filesApi.download(protectedFileId)}>Download vault file</button>
      <button
        type="button"
        onClick={() => void filesApi.upload(new Blob(['upload'], { type: 'application/pdf' }), 'vault', 'upload.pdf')}
      >
        Upload vault file
      </button>
    </section>
  )
}

function VaultPageHarness({
  onPasswordCleared,
  onProtectedMount,
}: {
  onPasswordCleared: () => void
  onProtectedMount: () => void
}) {
  const gate = useVaultGate()
  const [password, setPassword] = useState('')
  const clearPassword = useCallback(() => {
    setPassword('')
    onPasswordCleared()
  }, [onPasswordCleared])

  if (gate.status === 'unlocked') return <ProtectedVaultHarness onMount={onProtectedMount} />

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void gate.unlock(password, clearPassword)
  }

  return (
    <form onSubmit={submit}>
      <p role="status">{gate.status === 'verifying' ? 'Verifying password' : 'Vault locked'}</p>
      <label htmlFor="vault-password">Account password</label>
      <input
        id="vault-password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <button type="submit" disabled={gate.status === 'verifying'}>Unlock vault</button>
      {gate.error && <p role="alert">{gate.error}</p>}
    </form>
  )
}

function expectProtectedContentAbsent() {
  expect(screen.queryByRole('region', { name: 'Protected vault content' })).not.toBeInTheDocument()
  expect(screen.queryByText(protectedTitle)).not.toBeInTheDocument()
  expect(screen.queryByText('1 private document')).not.toBeInTheDocument()
  expect(screen.queryByText(protectedFilename, { exact: false })).not.toBeInTheDocument()
  expect(screen.queryByText(protectedTag, { exact: false })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Download vault file' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Upload vault file' })).not.toBeInTheDocument()
}

describe('useVaultGate reauthentication and locked boundary', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('starts locked on every mount and ignores persisted unlock-like values', () => {
    localStorage.setItem('bloomly.vault.unlocked', 'true')
    sessionStorage.setItem('vaultSession', 'unlocked')

    const first = mountGate()
    expect(first.result.current).toMatchObject({
      status: 'locked',
      error: null,
      lockReason: 'initial',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    first.unmount()

    const second = mountGate()
    expect(second.result.current).toMatchObject({
      status: 'locked',
      error: null,
      lockReason: 'initial',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('moves through verifying to unlocked only for the current user and clears the input callback', async () => {
    const password = 'correct-password'
    const reauthenticationToken = 'discarded-reauthentication-token'
    let resolveFetch!: (response: Response) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        }),
    )
    const gate = mountGate()
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
    const clearPassword = vi.fn()
    let unlockPromise!: Promise<boolean>

    act(() => {
      unlockPromise = gate.result.current.unlock(password, clearPassword)
    })

    expect(gate.result.current.status).toBe('verifying')
    expect(gate.result.current.error).toBeNull()
    expect(clearPassword).not.toHaveBeenCalled()

    let unlocked = false
    await act(async () => {
      resolveFetch(jsonResponse(200, { token: reauthenticationToken, user: currentUser }))
      unlocked = await unlockPromise
    })

    expect(unlocked).toBe(true)
    expect(gate.result.current.status).toBe('unlocked')
    expect(gate.result.current.error).toBeNull()
    expect(clearPassword).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${currentToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: currentUser.email, password }),
    })
    expect(storageWrite).not.toHaveBeenCalled()
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)
    expect(sessionStorage).toHaveLength(0)
    expect(persistentText()).not.toContain(password)
    expect(persistentText()).not.toContain(reauthenticationToken)
    expect(persistentText()).not.toContain('bloomly.vault')
    expect(persistentText()).not.toContain('unlocked')
  })

  it.each([
    {
      name: 'an incorrect password',
      password: 'wrong-password',
      response: jsonResponse(401, { error: 'Incorrect email or password' }),
      rejectedSecret: 'unused-token',
    },
    {
      name: 'a same-email response for a different user id',
      password: 'other-user-password',
      response: jsonResponse(200, {
        token: 'discarded-other-user-token',
        user: { ...currentUser, id: 'user-2' },
      }),
      rejectedSecret: 'discarded-other-user-token',
    },
  ])('keeps the main session locked and unchanged for $name', async ({ password, response, rejectedSecret }) => {
    fetchMock.mockResolvedValueOnce(response)
    const gate = mountGate()
    const clearPassword = vi.fn()
    let unlocked = true

    await act(async () => {
      unlocked = await gate.result.current.unlock(password, clearPassword)
    })

    expect(unlocked).toBe(false)
    expect(gate.result.current.status).toBe('locked')
    expect(gate.result.current.error).toBe(VAULT_UNLOCK_ERROR)
    expect(gate.result.current.error).not.toContain(currentUser.email)
    expect(gate.result.current.error).not.toContain('user-2')
    expect(clearPassword).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/login')
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)
    expect(persistentText()).not.toContain(password)
    expect(persistentText()).not.toContain(rejectedSecret)
  })

  it('mounts protected hooks and permits Vault requests only after same-user verification', async () => {
    seedMainSession()
    const user = userEvent.setup()
    const onPasswordCleared = vi.fn()
    const onProtectedMount = vi.fn()
    let loginAttempt = 0
    let resolveSuccessfulLogin!: (response: Response) => void

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(requestUrl(input), 'http://localhost')
      if (url.pathname === '/api/auth/login') {
        loginAttempt += 1
        if (loginAttempt === 1) return jsonResponse(401, { error: 'account details rejected' })
        if (loginAttempt === 2) {
          return jsonResponse(200, {
            token: 'discarded-same-email-other-user-token',
            user: { ...currentUser, id: 'user-2' },
          })
        }
        return await new Promise<Response>((resolve) => {
          resolveSuccessfulLogin = resolve
        })
      }
      if (url.pathname === '/api/records/vault_item') return jsonResponse(200, [])
      if (url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') {
        return jsonResponse(200, [])
      }
      if (url.pathname === '/api/files' && init?.body instanceof FormData) {
        return jsonResponse(201, {
          id: protectedFileId,
          purpose: 'vault',
          contentType: 'application/pdf',
          sizeBytes: 6,
          originalName: 'upload.pdf',
          createdAt: '2026-03-12T12:00:00Z',
        })
      }
      if (url.pathname === `/api/files/${protectedFileId}`) return blobResponse()
      throw new Error(`Unexpected request: ${requestUrl(input)}`)
    })

    const firstMount = render(
      <AuthProvider>
        <VaultPageHarness onPasswordCleared={onPasswordCleared} onProtectedMount={onProtectedMount} />
      </AuthProvider>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Vault locked')
    expect(screen.getByLabelText('Account password')).toHaveAttribute('type', 'password')
    expect(onProtectedMount).not.toHaveBeenCalled()
    expectProtectedContentAbsent()
    expect(protectedRequests()).toEqual([])

    await user.type(screen.getByLabelText('Account password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(VAULT_UNLOCK_ERROR)
    expect(screen.getByLabelText('Account password')).toHaveValue('')
    expect(onPasswordCleared).toHaveBeenCalledTimes(1)
    expect(onProtectedMount).not.toHaveBeenCalled()
    expectProtectedContentAbsent()
    expect(protectedRequests()).toEqual([])
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)

    await user.type(screen.getByLabelText('Account password'), 'same-email-other-user-password')
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }))

    await waitFor(() => expect(onPasswordCleared).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('alert')).toHaveTextContent(VAULT_UNLOCK_ERROR)
    expect(screen.getByLabelText('Account password')).toHaveValue('')
    expect(onProtectedMount).not.toHaveBeenCalled()
    expectProtectedContentAbsent()
    expect(protectedRequests()).toEqual([])
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)

    const successfulPassword = 'correct-password-only-in-request-memory'
    const discardedToken = 'discarded-success-token'
    await user.type(screen.getByLabelText('Account password'), successfulPassword)
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }))

    expect(screen.getByRole('status')).toHaveTextContent('Verifying password')
    expect(screen.getByLabelText('Account password')).toHaveValue(successfulPassword)
    expect(onProtectedMount).not.toHaveBeenCalled()
    expectProtectedContentAbsent()
    expect(protectedRequests()).toEqual([])

    await act(async () => {
      resolveSuccessfulLogin(jsonResponse(200, { token: discardedToken, user: currentUser }))
      await Promise.resolve()
    })

    await waitFor(() => expect(onProtectedMount).toHaveBeenCalledTimes(1))
    expect(onPasswordCleared).toHaveBeenCalledTimes(3)
    expect(screen.queryByLabelText('Account password')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Protected vault content' })).toBeInTheDocument()
    expect(screen.getByText(protectedTitle)).toBeInTheDocument()
    expect(screen.getByText('1 private document')).toBeInTheDocument()
    expect(screen.getByText(protectedFilename, { exact: false })).toBeInTheDocument()
    expect(screen.getByText(protectedTag, { exact: false })).toBeInTheDocument()
    expect(protectedRequests()).toEqual(['records', 'metadata'])
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)
    expect(persistentText()).not.toContain(successfulPassword)
    expect(persistentText()).not.toContain(discardedToken)
    expect(persistentText()).not.toContain('unlocked')

    await user.click(screen.getByRole('button', { name: 'Download vault file' }))
    await user.click(screen.getByRole('button', { name: 'Upload vault file' }))
    await waitFor(() => expect(protectedRequests()).toEqual(['records', 'metadata', 'download', 'upload']))

    firstMount.unmount()
    localStorage.setItem('bloomly.vault.unlocked', 'true')
    sessionStorage.setItem('bloomly.vault.session', 'unlocked')
    const protectedRequestCount = protectedRequests().length

    render(
      <AuthProvider>
        <VaultPageHarness onPasswordCleared={onPasswordCleared} onProtectedMount={onProtectedMount} />
      </AuthProvider>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Vault locked')
    expect(screen.getByLabelText('Account password')).toHaveValue('')
    expect(onProtectedMount).toHaveBeenCalledTimes(1)
    expectProtectedContentAbsent()
    expect(protectedRequests()).toHaveLength(protectedRequestCount)
  })

  it('runs registered cleanup synchronously before manual lock publication and supports idempotent unsubscribe', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: 'discarded-token', user: currentUser }))
    const gate = mountGate()

    await act(async () => {
      expect(await gate.result.current.unlock('correct-password', vi.fn())).toBe(true)
    })

    const order: string[] = []
    const cleanup = vi.fn(() => order.push(`cleanup:${gate.result.current.status}`))
    const removedCleanup = vi.fn()
    let unsubscribeRemoved!: () => void
    act(() => {
      gate.result.current.onLock(cleanup)
      unsubscribeRemoved = gate.result.current.onLock(removedCleanup)
      unsubscribeRemoved()
      unsubscribeRemoved()
    })

    act(() => {
      gate.result.current.lock()
      order.push('lock-returned')
    })

    expect(order).toEqual(['cleanup:unlocked', 'lock-returned'])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(removedCleanup).not.toHaveBeenCalled()
    expect(gate.result.current).toMatchObject({
      status: 'locked',
      error: null,
      lockReason: 'manual',
    })

    act(() => gate.result.current.lock())
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})
