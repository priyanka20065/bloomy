import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { VAULT_UNLOCK_ERROR } from '../lib/hooks/useVaultGate'
import {
  VAULT_ACCESS_NOTICE,
  VAULT_GATE_NOTICE,
  VAULT_STORAGE_NOTICE,
} from '../lib/vault'
import { PrivateVault } from '../pages/PrivateVault'

const currentToken = 'current-session-token'
const currentUser: User = {
  id: 'user-1',
  email: 'ana.long.address@example.com',
  name: 'Ana',
  profile: { onboardingCompleted: true },
}
const protectedText = [
  'Passport renewal',
  'private-passport.pdf',
  'identity-original',
  'Category: identity',
  '3 private documents',
]
const fetchMock = vi.fn()

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function isProtectedVaultRequest(input: RequestInfo | URL, init?: RequestInit): boolean {
  const url = new URL(requestUrl(input), 'http://localhost')
  if (url.pathname.startsWith('/api/records/vault_item')) return true
  if (url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') return true
  if (url.pathname.startsWith('/api/files/')) return true
  return url.pathname === '/api/files'
    && init?.body instanceof FormData
    && init.body.get('purpose') === 'vault'
}

function protectedRequests() {
  return fetchMock.mock.calls.filter(([input, init]) =>
    isProtectedVaultRequest(input as RequestInfo | URL, init as RequestInit | undefined),
  )
}

function seedSession() {
  localStorage.setItem(TOKEN_KEY, currentToken)
  localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
}

function renderVault() {
  seedSession()
  return render(
    <AuthProvider>
      <PrivateVault />
    </AuthProvider>,
  )
}

function expectNoProtectedDisclosure() {
  for (const value of protectedText) {
    expect(screen.queryByText(value, { exact: false })).not.toBeInTheDocument()
  }
  expect(screen.queryByRole('img')).not.toBeInTheDocument()
  expect(screen.queryByTitle(/preview/i)).not.toBeInTheDocument()
  expect(screen.queryByText(/\b(?:AI|OCR|sharing|summarization|cloud provider)\b/i)).not.toBeInTheDocument()
}

describe('locked Vault gate screen', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows only the locked privacy check with the current account and no protected request or disclosure', () => {
    renderVault()

    expect(screen.getByRole('heading', { level: 2, name: 'Private Vault' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Vault privacy check' })).toBeInTheDocument()
    expect(screen.getByText(VAULT_GATE_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(VAULT_ACCESS_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(VAULT_STORAGE_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(currentUser.email)).toBeInTheDocument()

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Vault locked.')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveAttribute('aria-atomic', 'true')

    const password = screen.getByLabelText('Account password')
    expect(password).toHaveAttribute('type', 'password')
    expect(password).toHaveAttribute('autocomplete', 'current-password')
    expect(password).toBeRequired()
    expect(password).toHaveClass('h-[52px]')
    expect(password).toHaveFocus()

    const unlock = screen.getByRole('button', { name: 'Unlock' })
    expect(unlock).toHaveClass('min-h-11')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(protectedRequests()).toHaveLength(0)
    expectNoProtectedDisclosure()
  })

  it('announces verification, clears and refocuses the field, and shows only a generic wrong-password error', async () => {
    let resolveLogin!: (response: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => {
      resolveLogin = resolve
    }))
    const user = userEvent.setup()
    renderVault()
    const password = screen.getByLabelText('Account password')

    await user.type(password, 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))

    expect(screen.getByRole('status')).toHaveTextContent('Verifying your account password…')
    expect(password).toBeDisabled()
    expect(password).toHaveValue('wrong-password')
    expect(screen.getByRole('button', { name: 'Verifying…' })).toBeDisabled()
    expect(protectedRequests()).toHaveLength(0)
    expectNoProtectedDisclosure()

    await act(async () => {
      resolveLogin(jsonResponse(401, {
        error: `No account for ${currentUser.email}; Passport renewal was not found`,
      }))
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(VAULT_UNLOCK_ERROR)
    expect(alert).not.toHaveTextContent('No account')
    expect(alert).not.toHaveTextContent(currentUser.email)
    expect(password).toHaveValue('')
    expect(password).toBeEnabled()
    await waitFor(() => expect(password).toHaveFocus())
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(JSON.stringify(currentUser))
    expect(protectedRequests()).toHaveLength(0)
    expectNoProtectedDisclosure()
  })

  it('unlocks for the same user by keyboard, loads vault data only after verification, and returns focused and empty after manual lock', async () => {
    const discardedToken = 'discarded-reauthentication-token'
    // The unlocked page loads an empty item list and empty file metadata.
    fetchMock.mockImplementation(async () => jsonResponse(200, []))
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      token: discardedToken,
      user: currentUser,
    }))
    const user = userEvent.setup()
    const mounted = renderVault()
    const password = screen.getByLabelText('Account password')

    await user.type(password, 'correct-password')
    await user.tab()
    const unlock = screen.getByRole('button', { name: 'Unlock' })
    expect(unlock).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(await screen.findByText('Vault unlocked.')).toBeInTheDocument()
    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
    expect(screen.queryByLabelText('Account password')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lock' })).toHaveClass('min-h-11')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(requestUrl(fetchMock.mock.calls[0][0] as RequestInfo | URL)).toBe('/api/auth/login')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ email: currentUser.email, password: 'correct-password' }),
    })
    expect(protectedRequests().map(([input]) => requestUrl(input as RequestInfo | URL))).toEqual([
      '/api/records/vault_item',
      '/api/files?purpose=vault',
    ])
    expect(localStorage.getItem(TOKEN_KEY)).toBe(currentToken)
    expect(localStorage.getItem(USER_KEY)).toBe(JSON.stringify(currentUser))
    expect(localStorage.getItem(TOKEN_KEY)).not.toBe(discardedToken)

    await user.click(screen.getByRole('button', { name: 'Lock' }))

    const lockedPassword = screen.getByLabelText('Account password')
    expect(screen.getByRole('status')).toHaveTextContent('Vault locked.')
    expect(lockedPassword).toHaveValue('')
    await waitFor(() => expect(lockedPassword).toHaveFocus())
    expect(screen.queryByRole('button', { name: 'Lock' })).not.toBeInTheDocument()
    expect(protectedRequests()).toHaveLength(2)
    expectNoProtectedDisclosure()

    mounted.unmount()
    const callsBeforeRemount = fetchMock.mock.calls.length
    renderVault()

    expect(screen.getByRole('status')).toHaveTextContent('Vault locked.')
    expect(screen.getByLabelText('Account password')).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Lock' })).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeRemount)
    expect(protectedRequests()).toHaveLength(2)
  })
})
