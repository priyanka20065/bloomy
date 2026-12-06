// Phase 8 task 15.6: the composed locked/unlocked Private Vault page.
// Requirements 1.3, 1.5, 1.8, 10.3, 10.4, 10.5, 10.12, 10.20, 10.21, 11.22, 16.3
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VAULT_IDLE_NOTICE, VAULT_PAGE_ANNOUNCEMENTS } from '../components/vault/VaultUnlocked'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import type { FileMeta } from '../lib/filesApi'
import { VAULT_ITEMS_LOAD_ERROR, VAULT_METADATA_LOAD_ERROR } from '../lib/hooks/useVault'
import type { RecordView } from '../lib/records'
import {
  VAULT_ACCESS_NOTICE,
  VAULT_GATE_NOTICE,
  VAULT_STORAGE_NOTICE,
  type VaultItemData,
} from '../lib/vault'
import { PrivateVault } from '../pages/PrivateVault'

const currentUser: User = {
  id: 'user-1',
  email: 'ana@example.com',
  name: 'Ana',
  profile: { onboardingCompleted: true },
}

const TAX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CARD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const FILE_A = '11111111-1111-4111-8111-111111111111'
const FILE_B = '22222222-2222-4222-8222-222222222222'
const FILE_C = '33333333-3333-4333-8333-333333333333'

const vaultRecord = (
  id: string,
  data: VaultItemData,
  date: string | null,
): RecordView<VaultItemData> => ({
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

type Responder = () => Response | Promise<Response>

/** Queued answers for the two protected list requests. An empty queue serves the fixtures. */
let itemResponses: Responder[] = []
let fileResponses: Responder[] = []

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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

/** An in-memory Auth, Record, and Files API for one signed-in user. */
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(requestUrl(input), 'http://localhost')
  const method = init?.method ?? 'GET'
  if (method === 'POST' && url.pathname === '/api/auth/login') {
    return jsonResponse(200, { token: 'discarded-reauthentication-token', user: currentUser })
  }
  if (method === 'GET' && url.pathname === '/api/records/vault_item') {
    return (itemResponses.shift() ?? (() => jsonResponse(200, ITEMS)))()
  }
  if (method === 'GET' && url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') {
    return (fileResponses.shift() ?? (() => jsonResponse(200, FILES)))()
  }
  const recordId = /^\/api\/records\/vault_item\/([^/]+)$/.exec(url.pathname)?.[1]
  if (recordId !== undefined && method === 'PUT') {
    const body = JSON.parse(String(init?.body)) as { date: string | null; data: VaultItemData }
    return jsonResponse(200, vaultRecord(recordId, body.data, body.date))
  }
  if (recordId !== undefined && method === 'DELETE') return new Response(null, { status: 204 })
  return jsonResponse(500, { error: `Unexpected ${method} ${url.pathname}` })
})

const describeCall = ([input, init]: [RequestInfo | URL, RequestInit?]): string =>
  `${init?.method ?? 'GET'} ${requestUrl(input)}`

/** Every request for Vault records or Vault files, in call order. */
function protectedCalls(): string[] {
  return fetchMock.mock.calls
    .filter(([input]) => {
      const { pathname } = new URL(requestUrl(input), 'http://localhost')
      return pathname.startsWith('/api/records/vault_item') || pathname.startsWith('/api/files')
    })
    .map(describeCall)
}

function renderVault() {
  return render(
    <AuthProvider>
      <PrivateVault />
    </AuthProvider>,
  )
}

async function unlock(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Account password'), 'correct-password')
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  await screen.findByText('Vault unlocked.')
}

describe('Private Vault page', () => {
  beforeEach(() => {
    itemResponses = []
    fileResponses = []
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.setItem(TOKEN_KEY, 'current-session-token')
    localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders only the gate while locked, then composes the unlocked vault after verification', async () => {
    const user = userEvent.setup()
    renderVault()

    expect(screen.getByLabelText('Account password')).toBeInTheDocument()
    expect(screen.queryByText(VAULT_IDLE_NOTICE)).not.toBeInTheDocument()
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lock' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Documents' })).not.toBeInTheDocument()
    expect(protectedCalls()).toEqual([])

    await unlock(user)

    const heading = screen.getByRole('heading', { level: 2, name: 'Private Vault' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.queryByLabelText('Account password')).not.toBeInTheDocument()
    for (const notice of [VAULT_IDLE_NOTICE, VAULT_STORAGE_NOTICE, VAULT_ACCESS_NOTICE, VAULT_GATE_NOTICE]) {
      expect(screen.getByText(notice)).toBeInTheDocument()
    }
    expect(VAULT_IDLE_NOTICE).toMatch(/five minutes without activity/)
    expect(screen.getAllByRole('button', { name: 'Lock' })).toHaveLength(1)
    expect(screen.getByRole('search', { name: 'Find documents' })).toBeInTheDocument()

    const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
    expect(screen.getByRole('article', { name: 'Insurance card' })).toBeInTheDocument()
    expect(await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })).toBeInTheDocument()
    expect(within(tax).getByRole('button', { name: 'Download tax-page-2.png' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add document' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading vault documents' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    // Only the two list requests: no file bytes are fetched before an explicit preview or download.
    expect(protectedCalls()).toEqual(['GET /api/records/vault_item', 'GET /api/files?purpose=vault'])
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByText(/\b(?:AI|OCR|sharing|summari[sz]ation|cloud)\b/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /share|ocr|extract|summar|cloud/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Lock' }))

    expect(await screen.findByLabelText('Account password')).toBeInTheDocument()
    expect(screen.queryByText('Tax return 2025')).not.toBeInTheDocument()
    expect(screen.queryByText('tax-page-1.pdf', { exact: false })).not.toBeInTheDocument()
    expect(screen.queryByText(VAULT_IDLE_NOTICE)).not.toBeInTheDocument()
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
    expect(protectedCalls()).toHaveLength(2)
  })

  it('shows distinct loading, list-error, and empty states and retries the failed list', async () => {
    const pendingItems = deferred<Response>()
    itemResponses.push(() => pendingItems.promise, () => jsonResponse(200, []))
    fileResponses.push(() => jsonResponse(200, []), () => jsonResponse(200, []))
    const user = userEvent.setup()
    renderVault()
    await unlock(user)

    const loading = screen.getByRole('status', { name: 'Loading vault documents' })
    expect(loading).toHaveTextContent('Loading your vault documents…')
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lock' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument()
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument()

    await act(async () => {
      pendingItems.resolve(jsonResponse(500, { error: 'Passport renewal could not be read' }))
    })

    const failure = await screen.findByRole('alert')
    expect(failure).toHaveTextContent(VAULT_ITEMS_LOAD_ERROR)
    expect(failure).not.toHaveTextContent('Passport renewal')
    expect(screen.queryByRole('status', { name: 'Loading vault documents' })).not.toBeInTheDocument()
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument()

    await user.click(within(failure).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const documents = screen.getByRole('heading', { name: 'Documents' })
    await waitFor(() => expect(documents).toHaveFocus())
    expect(protectedCalls()).toEqual([
      'GET /api/records/vault_item',
      'GET /api/files?purpose=vault',
      'GET /api/records/vault_item',
      'GET /api/files?purpose=vault',
    ])

    const add = screen.getByRole('button', { name: 'Add document' })
    await user.click(add)
    const editor = screen.getByRole('dialog', { name: 'Add vault item' })
    expect(within(editor).getByRole('textbox', { name: /Title/ })).toHaveFocus()
    await user.click(within(editor).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(add).toHaveFocus())
  })

  it('keeps loaded items visible when file details fail and retries only the file metadata', async () => {
    fileResponses.push(() => jsonResponse(500, { error: 'tax-page-1.pdf is unavailable' }))
    const user = userEvent.setup()
    renderVault()
    await unlock(user)

    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent(VAULT_METADATA_LOAD_ERROR)
    expect(notice).not.toHaveTextContent('tax-page-1.pdf')
    const tax = screen.getByRole('article', { name: 'Tax return 2025' })
    expect(within(tax).getAllByText('File details are not available right now.')).toHaveLength(2)
    expect(within(tax).queryByRole('button', { name: /^Preview/ })).not.toBeInTheDocument()

    await user.click(within(notice).getByRole('button', { name: 'Try again' }))

    expect(await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus())
    expect(protectedCalls()).toEqual([
      'GET /api/records/vault_item',
      'GET /api/files?purpose=vault',
      'GET /api/files?purpose=vault',
    ])
  })

  it('announces card and editor saves and a confirmed deletion from the page live region', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const card = await screen.findByRole('article', { name: 'Insurance card' })

    await user.click(within(card).getByRole('button', { name: 'Favorite Insurance card' }))
    const live = await screen.findByText(VAULT_PAGE_ANNOUNCEMENTS.favorited)
    expect(live).toHaveAttribute('role', 'status')
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(within(card).getByRole('button', { name: 'Unfavorite Insurance card' })).toBeInTheDocument()

    const edit = within(card).getByRole('button', { name: 'Edit Insurance card' })
    await user.click(edit)
    const editor = screen.getByRole('dialog', { name: 'Edit vault item' })
    const title = within(editor).getByRole('textbox', { name: /Title/ })
    await user.clear(title)
    await user.type(title, 'Health insurance card')
    await user.click(within(editor).getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(live).toHaveTextContent(VAULT_PAGE_ANNOUNCEMENTS.updated))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Health insurance card' })).toBe(card)
    await waitFor(() => expect(edit).toHaveFocus())

    await user.click(within(card).getByRole('button', { name: 'Delete Health insurance card' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(confirm).toHaveTextContent('This vault item has 1 linked file.')
    await user.click(within(confirm).getByRole('button', { name: 'Delete vault item' }))

    await waitFor(() => expect(live).toHaveTextContent(VAULT_PAGE_ANNOUNCEMENTS.deleted))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(card).not.toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Tax return 2025' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus())
    expect(
      fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET').map(describeCall),
    ).toEqual([
      'POST /api/auth/login',
      `PUT /api/records/vault_item/${CARD_ID}`,
      `PUT /api/records/vault_item/${CARD_ID}`,
      `DELETE /api/records/vault_item/${CARD_ID}`,
    ])
  })
})
