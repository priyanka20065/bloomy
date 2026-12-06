// Phase 8 task 15.7: the Private Vault privacy gate through the real page. Every test inspects both
// the DOM/accessibility tree and the recorded fetch calls: nothing protected is requested or labelled
// before verification, and every relock path removes all of it again.
// Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7, 10.11, 10.12, 10.13, 10.14, 10.15, 10.16, 10.17,
// 16.11, 18.8, 18.9
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth, type User } from '../lib/auth'
import type { FileMeta } from '../lib/filesApi'
import { VAULT_UNLOCK_ERROR } from '../lib/hooks/useVaultGate'
import type { RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'
import { PrivateVault } from '../pages/PrivateVault'
import { setVisibility } from './media'

type Interaction = ReturnType<typeof userEvent.setup>
type Reply = () => Response

const FIVE_MINUTES_MS = 5 * 60 * 1000
const CURRENT_TOKEN = 'current-session-token'
const DISCARDED_TOKEN = 'discarded-reauthentication-token'
const SESSION_ENDED = 'Vault locked because your account session ended.'

const currentUser: User = {
  id: 'user-1',
  email: 'ana@example.com',
  name: 'Ana',
  profile: { onboardingCompleted: true },
}
const otherUser: User = { id: 'user-2', email: 'other.account@example.com', name: 'Other', profile: null }

const TAX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CARD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const FILE_A = '11111111-1111-4111-8111-111111111111'
const FILE_B = '22222222-2222-4222-8222-222222222222'
const FILE_C = '33333333-3333-4333-8333-333333333333'

const vaultRecord = (id: string, data: VaultItemData, date: string | null): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date,
  data,
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-01T09:00:00Z',
})

const ITEMS = [
  vaultRecord(TAX_ID, {
    title: 'Tax return 2025',
    category: 'bill',
    tags: ['household'],
    favorite: false,
    archived: false,
    fileIds: [FILE_A, FILE_B],
  }, '2026-03-01'),
  vaultRecord(CARD_ID, {
    title: 'Insurance card',
    category: 'insurance',
    provider: 'Northwind Health',
    favorite: false,
    archived: false,
    fileIds: [FILE_C],
  }, null),
]

const metadata = (id: string, originalName: string, contentType: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 2048,
  originalName,
  createdAt: '2026-03-01T09:00:00Z',
})

const FILES = [
  metadata(FILE_A, 'tax-page-1.pdf', 'application/pdf'),
  metadata(FILE_B, 'tax-page-2.png', 'image/png'),
  metadata(FILE_C, 'insurance-card.jpg', 'image/jpeg'),
]

/** Titles, categories, provider, tag, file names, and counts that must not exist while locked. */
const PROTECTED_TEXT: readonly RegExp[] = [
  /Tax return 2025/,
  /Insurance/,
  /Northwind Health/,
  /household/,
  /\bBill\b/,
  /tax-page-1\.pdf/,
  /tax-page-2\.png/,
  /insurance-card\.jpg/,
  /Category:/,
  /Files:/,
  /\b\d+ (?:files?|documents?)\b/,
  /Showing \d+ of \d+/,
]

const LIST_REQUESTS = ['GET /api/records/vault_item', 'GET /api/files?purpose=vault']

/** Queued answers. An empty login queue verifies the current user; a PUT gets only a queued answer. */
let loginReplies: Reply[] = []
let updateReplies: Reply[] = []
let previousPath = '/'

/** Only the fields `api()` reads. There is no body stream, so the idle test can use fake timers. */
const reply = (status: number, body: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** An in-memory Auth, Record, and Files API for one signed-in user. */
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(requestUrl(input), 'http://localhost')
  const method = init?.method ?? 'GET'
  if (method === 'POST' && url.pathname === '/api/auth/login') {
    return (loginReplies.shift() ?? (() => reply(200, { token: DISCARDED_TOKEN, user: currentUser })))()
  }
  if (method === 'GET' && url.pathname === '/api/records/vault_item') return reply(200, ITEMS)
  if (method === 'GET' && url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') {
    return reply(200, FILES)
  }
  const queuedUpdate = method === 'PUT' && url.pathname.startsWith('/api/records/vault_item/')
    ? updateReplies.shift()
    : undefined
  return queuedUpdate ? queuedUpdate() : reply(500, { error: `Unexpected ${method} ${url.pathname}` })
})

const describeCall = ([input, init]: [RequestInfo | URL, RequestInit?]): string =>
  `${init?.method ?? 'GET'} ${requestUrl(input)}`

const allCalls = (): string[] => fetchMock.mock.calls.map(describeCall)

/** Every request for Vault records or Vault files, in call order. */
function protectedCalls(): string[] {
  return fetchMock.mock.calls
    .filter(([input]) => {
      const { pathname } = new URL(requestUrl(input), 'http://localhost')
      return pathname.startsWith('/api/records/vault_item') || pathname.startsWith('/api/files')
    })
    .map(describeCall)
}

/** The page inside a landmark, so the locked accessibility tree can be inspected on its own. */
function VaultPage() {
  return (
    <main aria-label="Vault page">
      <PrivateVault />
    </main>
  )
}

/** Stands in for the app's sign-out control, which lives outside the Vault page. */
function SignOutButton() {
  const { logout } = useAuth()
  return (
    <button type="button" onClick={logout}>
      Sign out
    </button>
  )
}

function renderVault() {
  return render(
    <AuthProvider>
      <SignOutButton />
      <VaultPage />
    </AuthProvider>,
  )
}

function VaultRoutes() {
  return (
    <MemoryRouter initialEntries={['/life/private-vault']}>
      <AuthProvider>
        <nav aria-label="Test navigation">
          <Link to="/life">Go to My Life</Link>
          <Link to="/life/private-vault">Open Private Vault</Link>
        </nav>
        <Routes>
          <Route path="/life" element={<h1>My Life</h1>} />
          <Route path="/life/private-vault" element={<VaultPage />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  )
}

/** Unlocks with the account password and waits until items and file details are on screen. */
async function unlock(user: Interaction) {
  await user.type(screen.getByLabelText('Account password'), 'correct-password')
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
  expect(await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })).toBeInTheDocument()
}

/** Lets settled fetch promises and their React updates finish without advancing any timer. */
async function settle() {
  for (let turn = 0; turn < 2; turn += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

/** Visible and screen-reader-only text, plus the attribute text that names elements. */
function exposedText(): string {
  const attributes = ['aria-label', 'title', 'alt', 'placeholder']
  const names = Array.from(document.body.querySelectorAll('[aria-label], [title], [alt], [placeholder]'))
    .flatMap((element) => attributes.map((name) => element.getAttribute(name) ?? ''))
  return [document.body.textContent ?? '', ...names].join('\n')
}

function expectNoProtectedText() {
  const text = exposedText()
  for (const pattern of PROTECTED_TEXT) expect(text).not.toMatch(pattern)
  expect(document.querySelector('[data-vault-item-id]')).toBeNull()
}

/** The locked page exposes only its title, the privacy check, one status, the password field, and Unlock. */
function expectLocked(status: string) {
  const page = screen.getByRole('main', { name: 'Vault page' })
  expect(within(page).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Private Vault'])
  expect(within(page).getByRole('region', { name: 'Vault privacy check' })).toBeInTheDocument()
  expect(within(page).getByRole('status').textContent).toBe(status)
  expect(within(page).getAllByRole('button').map((button) => button.textContent)).toEqual(['Unlock'])
  const password = within(page).getByLabelText('Account password')
  expect(password).toHaveAttribute('type', 'password')
  expect(password).toHaveValue('')
  expect(password).toBeEnabled()
  for (const role of ['article', 'list', 'search', 'img', 'dialog', 'alertdialog', 'link', 'table']) {
    expect(within(page).queryByRole(role)).not.toBeInTheDocument()
  }
  expectNoProtectedText()
}

interface RelockCase {
  event: string
  status: string
  /** Whether the event also removes the stored account session. */
  sessionCleared: boolean
  /** Protected requests made by the triggering action itself. */
  extraRequests: string[]
  trigger(user: Interaction): Promise<void>
}

const relockCases: RelockCase[] = [
  {
    event: 'the Lock button',
    status: 'Vault locked.',
    sessionCleared: false,
    extraRequests: [],
    trigger: (user) => user.click(screen.getByRole('button', { name: 'Lock' })),
  },
  {
    event: 'a hidden tab',
    status: 'Vault locked because this page was hidden.',
    sessionCleared: false,
    extraRequests: [],
    trigger: async () => {
      act(() => {
        setVisibility('hidden')
      })
    },
  },
  {
    event: 'sign-out',
    status: SESSION_ENDED,
    sessionCleared: true,
    extraRequests: [],
    trigger: (user) => user.click(screen.getByRole('button', { name: 'Sign out' })),
  },
  {
    event: 'an expired session token',
    status: SESSION_ENDED,
    sessionCleared: true,
    extraRequests: [`PUT /api/records/vault_item/${CARD_ID}`],
    trigger: async (user) => {
      updateReplies.push(() => reply(401, { error: 'Session expired' }))
      await user.click(screen.getByRole('button', { name: 'Favorite Insurance card' }))
    },
  },
]

describe('Private Vault privacy gate on the page', () => {
  beforeEach(() => {
    loginReplies = []
    updateReplies = []
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    setVisibility('visible')
    localStorage.setItem(TOKEN_KEY, CURRENT_TOKEN)
    localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
    previousPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    // A non-auth 401 calls window.location.assign('/login') unless already there; jsdom cannot navigate.
    window.history.replaceState(null, '', '/login')
  })

  afterEach(() => {
    vi.useRealTimers()
    window.history.replaceState(null, '', previousPath)
    vi.unstubAllGlobals()
  })

  it('starts locked with no protected request or label, then loads vault data only after same-user verification', async () => {
    const user = userEvent.setup()
    renderVault()

    expectLocked('Vault locked.')
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByText(currentUser.email)).toBeInTheDocument()
    expect(screen.getByLabelText('Account password')).toHaveFocus()
    expect(fetchMock).not.toHaveBeenCalled()

    await unlock(user)

    expect(screen.getByText('Vault unlocked.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Account password')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lock' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Insurance card' })).toHaveTextContent('Northwind Health')
    expect(allCalls()).toEqual(['POST /api/auth/login', ...LIST_REQUESTS])
    const [[, login], ...lists] = fetchMock.mock.calls
    expect(JSON.parse(String(login?.body))).toEqual({ email: currentUser.email, password: 'correct-password' })
    // The verification token is discarded: protected requests keep using the current session.
    for (const [, init] of lists) {
      expect(init?.headers).toMatchObject({ Authorization: `Bearer ${CURRENT_TOKEN}` })
    }
    expect(localStorage.getItem(TOKEN_KEY)).toBe(CURRENT_TOKEN)
    expect(localStorage.getItem(USER_KEY)).toBe(JSON.stringify(currentUser))
  })

  it('stays locked with one generic error after a wrong password or another account verification', async () => {
    loginReplies.push(
      () => reply(401, { error: `Wrong password for ${currentUser.email}; Tax return 2025 stays hidden` }),
      () => reply(200, { token: 'other-account-token', user: otherUser }),
    )
    const user = userEvent.setup()
    renderVault()
    const password = screen.getByLabelText('Account password')

    for (const attempt of ['wrong-password', 'other-account-password']) {
      await user.type(password, attempt)
      await user.click(screen.getByRole('button', { name: 'Unlock' }))

      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toBe(VAULT_UNLOCK_ERROR)
      expect(password).toHaveAttribute('aria-invalid', 'true')
      expect(password).toHaveAccessibleDescription(expect.stringContaining(VAULT_UNLOCK_ERROR))
      await waitFor(() => expect(password).toHaveFocus())
      expectLocked('Vault locked.')
    }

    expect(document.body).not.toHaveTextContent(otherUser.email)
    expect(localStorage.getItem(TOKEN_KEY)).toBe(CURRENT_TOKEN)
    expect(localStorage.getItem(USER_KEY)).toBe(JSON.stringify(currentUser))
    expect(allCalls()).toEqual(['POST /api/auth/login', 'POST /api/auth/login'])
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as unknown)).toEqual([
      { email: currentUser.email, password: 'wrong-password' },
      { email: currentUser.email, password: 'other-account-password' },
    ])
    expect(protectedCalls()).toEqual([])
  })

  it.each(relockCases)('relocks at once on $event and removes every protected label', async ({
    status,
    sessionCleared,
    extraRequests,
    trigger,
  }) => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    expect(screen.getByRole('list', { name: 'Tags' })).toHaveTextContent('household')
    expect(protectedCalls()).toEqual(LIST_REQUESTS)

    await trigger(user)

    expect(await screen.findByText(status)).toHaveAttribute('role', 'status')
    expectLocked(status)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Account password')).toHaveFocus())
    expect(localStorage.getItem(TOKEN_KEY)).toBe(sessionCleared ? null : CURRENT_TOKEN)

    // Showing the tab again neither unlocks nor requests anything.
    act(() => {
      setVisibility('visible')
    })
    expectLocked(status)
    expect(protectedCalls()).toEqual([...LIST_REQUESTS, ...extraRequests])
  })

  it('relocks after five idle minutes, and Vault activity restarts the full deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2026-03-12T12:00:00.000Z'))
    renderVault()
    fireEvent.change(screen.getByLabelText('Account password'), { target: { value: 'correct-password' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    })
    await settle()
    const tax = screen.getByRole('article', { name: 'Tax return 2025' })
    expect(within(tax).getByRole('button', { name: 'Preview tax-page-1.pdf' })).toBeInTheDocument()

    // One millisecond before the first deadline, typing in Search counts as Vault activity.
    act(() => {
      vi.advanceTimersByTime(FIVE_MINUTES_MS - 1)
    })
    expect(screen.getByRole('button', { name: 'Lock' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByLabelText('Search documents'), { key: 'T' })

    act(() => {
      vi.advanceTimersByTime(FIVE_MINUTES_MS - 1)
    })
    expect(screen.getByRole('article', { name: 'Tax return 2025' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Account password')).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expectLocked('Vault locked after five minutes without activity.')
    expect(protectedCalls()).toEqual(LIST_REQUESTS)
  })

  it('ends the session on navigation, then starts locked on the next visit and after a reload', async () => {
    const user = userEvent.setup()
    const first = render(<VaultRoutes />)
    expectLocked('Vault locked.')
    await unlock(user)

    await user.click(screen.getByRole('link', { name: 'Go to My Life' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'My Life' })).toBeInTheDocument()
    expect(screen.queryByRole('main', { name: 'Vault page' })).not.toBeInTheDocument()
    expectNoProtectedText()

    await user.click(screen.getByRole('link', { name: 'Open Private Vault' }))
    expect(await screen.findByText('Vault locked.')).toBeInTheDocument()
    expectLocked('Vault locked.')
    expect(protectedCalls()).toEqual(LIST_REQUESTS)

    // A fresh unlock starts a new session, and reloading that unlocked page starts locked again.
    await unlock(user)
    expect(protectedCalls()).toEqual([...LIST_REQUESTS, ...LIST_REQUESTS])
    const callsBeforeReload = fetchMock.mock.calls.length
    first.unmount()
    render(<VaultRoutes />)

    expectLocked('Vault locked.')
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeReload)
    expect(protectedCalls()).toEqual([...LIST_REQUESTS, ...LIST_REQUESTS])
  })
})
