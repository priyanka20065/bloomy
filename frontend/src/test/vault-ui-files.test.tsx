// Phase 8 task 15.9: page-level Vault preview, download, deletion, lock during preview, and security copy.
// Requirements 10.20, 10.21, 11.9, 11.10, 11.11, 11.12, 11.13, 11.17, 11.18, 11.19, 11.20, 11.21,
// 11.22, 13.10, 13.11, 16.10
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VAULT_CLEANUP_SESSION_NOTE } from '../components/vault/VaultCleanupNotice'
import { VAULT_DELETE_ONLY_FILE_NOTE } from '../components/vault/VaultDeleteDialog'
import { VAULT_PREVIEW_ON_DEMAND_NOTE, VAULT_PREVIEW_RELEASE_NOTE } from '../components/vault/VaultPreview'
import { VAULT_IDLE_NOTICE, VAULT_PAGE_ANNOUNCEMENTS } from '../components/vault/VaultUnlocked'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import type { FileMeta } from '../lib/filesApi'
import { VAULT_DELETE_ERROR, VAULT_DOWNLOAD_ERROR, VAULT_PREVIEW_ERROR } from '../lib/hooks/useVault'
import type { RecordView } from '../lib/records'
import {
  VAULT_ACCESS_NOTICE,
  VAULT_GATE_NOTICE,
  VAULT_PRIVACY_NOTICE,
  VAULT_STORAGE_NOTICE,
  type VaultItemData,
} from '../lib/vault'
import { PrivateVault } from '../pages/PrivateVault'

type Interaction = ReturnType<typeof userEvent.setup>
type Responder = () => Response

/** Each flow types a password and walks dialogs through userEvent, which is slow under load. */
const FLOW_TIMEOUT = 20_000

const currentUser: User = {
  id: 'user-1',
  email: 'ana@example.com',
  name: 'Ana',
  profile: { onboardingCompleted: true },
}
const SESSION_TOKEN = 'current-session-token'
const PASSWORD = 'correct-password'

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

/** Titles, the provider, and file names. None may stay on screen or in storage once the vault locks. */
const PROTECTED_TEXT = [
  'Tax return 2025',
  'Insurance card',
  'Northwind Health',
  'tax-page-1.pdf',
  'tax-page-2.png',
  'insurance-card.jpg',
]
const LIST_CALLS = ['GET /api/records/vault_item', 'GET /api/files?purpose=vault']

/** Queued answers for single-file byte downloads and item deletes. An empty queue succeeds. */
let downloadReplies: Responder[] = []
let deleteReplies: Responder[] = []
/** File byte fetches, Object URL creations and revocations, and download-link clicks, in order. */
let events: string[] = []
let created: string[] = []
let revoked: string[] = []
let clicks: Array<{ href: string | null; download: string; connected: boolean }> = []
let restoreClick: () => void = () => undefined
let previousPath = '/'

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

/** An in-memory Auth, Record, and Files API for one signed-in user. */
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(requestUrl(input), 'http://localhost')
  const method = init?.method ?? 'GET'
  if (method === 'POST' && url.pathname === '/api/auth/login') {
    return jsonResponse(200, { token: 'discarded-reauthentication-token', user: currentUser })
  }
  if (method === 'GET' && url.pathname === '/api/records/vault_item') return jsonResponse(200, ITEMS)
  if (method === 'GET' && url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') {
    return jsonResponse(200, FILES)
  }
  const fileId = /^\/api\/files\/([^/]+)$/.exec(url.pathname)?.[1]
  const meta = FILES.find(({ id }) => id === fileId)
  if (method === 'GET' && meta !== undefined) {
    events.push(`fetch:${meta.id}`)
    const reply = downloadReplies.shift()
    if (reply !== undefined) return reply()
    return new Response('decrypted-file-bytes', { status: 200, headers: { 'Content-Type': meta.contentType } })
  }
  const recordId = /^\/api\/records\/vault_item\/([^/]+)$/.exec(url.pathname)?.[1]
  if (method === 'DELETE' && recordId !== undefined) {
    return (deleteReplies.shift() ?? (() => new Response(null, { status: 204 })))()
  }
  return jsonResponse(500, { error: `Unexpected ${method} ${url.pathname}` })
})

const describeCall = ([input, init]: [RequestInfo | URL, RequestInit?]): string =>
  `${init?.method ?? 'GET'} ${requestUrl(input)}`

const listCalls = (): string[] =>
  fetchMock.mock.calls.map(describeCall).filter((call) => LIST_CALLS.includes(call))

const mutationCalls = (): string[] =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET').map(describeCall)

const fileDownloads = (): string[] =>
  events.filter((event) => event.startsWith('fetch:')).map((event) => event.slice('fetch:'.length))

/** The Authorization header sent with the first byte download of one file. */
function downloadAuthorization(fileId: string): string | null {
  const call = fetchMock.mock.calls.find(([input]) => requestUrl(input) === `/api/files/${fileId}`)
  return new Headers(call?.[1]?.headers).get('Authorization')
}

const nativeCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const nativeRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')

function setUrlMethod(
  name: 'createObjectURL' | 'revokeObjectURL',
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) Reflect.deleteProperty(URL, name)
  else Object.defineProperty(URL, name, descriptor)
}

/** Deterministic Object URLs whose creation and revocation are recorded in `events`. */
function stubObjectUrls(): void {
  setUrlMethod('createObjectURL', {
    configurable: true,
    writable: true,
    value: () => {
      const url = `blob:vault-test-${created.length + 1}`
      created.push(url)
      events.push(`create:${url}`)
      return url
    },
  })
  setUrlMethod('revokeObjectURL', {
    configurable: true,
    writable: true,
    value: (url: string) => {
      revoked.push(url)
      events.push(`revoke:${url}`)
    },
  })
}

/** Records the hidden download link instead of letting jsdom try to navigate to it. */
function stubDownloadClicks(): void {
  const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicks.push({ href: this.getAttribute('href'), download: this.download, connected: this.isConnected })
    events.push(`click:${this.download}`)
  })
  restoreClick = () => spy.mockRestore()
}

/** A local copy of test/media.ts: sets the page visibility and dispatches `visibilitychange`. */
function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
}

function renderVault() {
  return render(
    <AuthProvider>
      <PrivateVault />
    </AuthProvider>,
  )
}

async function unlock(user: Interaction) {
  await user.type(screen.getByLabelText('Account password'), PASSWORD)
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  await screen.findByText('Vault unlocked.')
}

/** Opens the one-file card's image preview and waits until its newest Object URL renders. */
async function openCardPreview(user: Interaction): Promise<HTMLElement> {
  const card = await screen.findByRole('article', { name: 'Insurance card' })
  await user.click(await within(card).findByRole('button', { name: 'Preview insurance-card.jpg' }))
  const dialog = screen.getByRole('dialog', { name: 'insurance-card.jpg' })
  const image = await within(dialog).findByRole('img', { name: 'Preview of insurance-card.jpg' })
  expect(image).toHaveAttribute('src', created.at(-1))
  return dialog
}

function storageEntries(storage: Storage): string[] {
  const entries: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) entries.push(`${key}=${storage.getItem(key) ?? ''}`)
  }
  return entries
}

/** No password, Object URL, title, or file name reaches browser storage or the address bar. */
function expectNoPersistentPlaintext(): void {
  const persisted = [
    ...storageEntries(localStorage),
    ...storageEntries(sessionStorage),
    window.location.href,
  ].join('\n')
  for (const secret of ['blob:', PASSWORD, ...PROTECTED_TEXT]) expect(persisted).not.toContain(secret)
}

/** A locked page keeps no dialog, image, frame, link, Object URL, title, or file name. */
function expectNoProtectedDisplay(): void {
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(document.querySelector('img, iframe, a')).toBeNull()
  for (const secret of ['blob:', ...PROTECTED_TEXT]) expect(document.body.innerHTML).not.toContain(secret)
}

const ENCRYPTION_WORDS = /encrypt|decrypt|AES-256/i
const GATE_WORDS = /\b(?:gate|password|privacy check|unlock\w*|lock(?:s|ed|ing)?)\b/i
const STORAGE_WORDS = /\b(?:backend|encrypted) storage\b/i
const DENIES_ENCRYPTION = /\bis not encryption\b/i
const EXTRA_CONTROLS = /\b(?:ai|ocr|extract\w*|summar\w*|share|sharing|cloud)\b/i

const sentences = (text: string): string[] =>
  text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)

/** Visible and screen-reader text on the page, without aria-hidden icon ligatures. */
function pageText(): string {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!node.parentElement?.closest('[aria-hidden="true"]')) parts.push(node.textContent ?? '')
  }
  return parts.join(' ')
}

/** Every sentence about encryption credits backend storage, unless it is the gate denying it. */
function expectEncryptionOnlyInStorage(copy: readonly string[]): void {
  const claims = copy.filter((sentence) => ENCRYPTION_WORDS.test(sentence))
  expect(claims).not.toEqual([])
  for (const sentence of claims) {
    if (DENIES_ENCRYPTION.test(sentence)) continue
    expect(sentence).toMatch(STORAGE_WORDS)
    expect(sentence).not.toMatch(GATE_WORDS)
  }
}

function expectNoExtraControls(): void {
  for (const control of [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')]) {
    expect(control).not.toHaveAccessibleName(EXTRA_CONTROLS)
  }
}

describe('Private Vault files, deletion, and security copy', () => {
  beforeEach(() => {
    downloadReplies = []
    deleteReplies = []
    events = []
    created = []
    revoked = []
    clicks = []
    previousPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    stubObjectUrls()
    stubDownloadClicks()
    setVisibility('visible')
    localStorage.setItem(TOKEN_KEY, SESSION_TOKEN)
    localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
  })

  afterEach(() => {
    // Unmount first, so the session cleanup at unmount still runs against the stubs.
    cleanup()
    restoreClick()
    setUrlMethod('createObjectURL', nativeCreateObjectUrl)
    setUrlMethod('revokeObjectURL', nativeRevokeObjectUrl)
    setVisibility('visible')
    window.history.replaceState(null, '', previousPath)
    vi.unstubAllGlobals()
  })

  it('fetches bytes only for an explicit PDF or image preview and revokes each URL on switch and close', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
    const opener = await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })

    // Loading items and file details downloads no bytes and creates no URL, image, frame, or link.
    expect(listCalls()).toEqual(LIST_CALLS)
    expect(fileDownloads()).toEqual([])
    expect(created).toEqual([])
    expect(document.querySelector('img, iframe, a')).toBeNull()

    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'tax-page-1.pdf' })
    const frame = await within(dialog).findByTitle('PDF preview of tax-page-1.pdf')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('src', 'blob:vault-test-1')
    expect(downloadAuthorization(FILE_A)).toBe(`Bearer ${SESSION_TOKEN}`)
    expect(within(dialog).getByText(VAULT_PREVIEW_RELEASE_NOTE)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Next file' }))

    const image = await within(dialog).findByRole('img', { name: 'Preview of tax-page-2.png' })
    expect(image).toHaveAttribute('src', 'blob:vault-test-2')
    expect(screen.getByRole('dialog', { name: 'tax-page-2.png' })).toBe(dialog)
    expect(dialog.querySelector('iframe')).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Close preview' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.querySelector('img, iframe, a')).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
    // Switching revokes the PDF URL before the image is requested. Closing revokes the image URL.
    expect(events).toEqual([
      `fetch:${FILE_A}`,
      'create:blob:vault-test-1',
      'revoke:blob:vault-test-1',
      `fetch:${FILE_B}`,
      'create:blob:vault-test-2',
      'revoke:blob:vault-test-2',
    ])
    expect(listCalls()).toEqual(LIST_CALLS)
  }, FLOW_TIMEOUT)

  it('downloads with the stored file name and shows quiet, retryable errors for failed fetches', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
    const card = screen.getByRole('article', { name: 'Insurance card' })

    await user.click(await within(card).findByRole('button', { name: 'Download insurance-card.jpg' }))

    expect(await within(card).findByText('Download started for insurance-card.jpg.')).toBeInTheDocument()
    expect(clicks).toEqual([{ href: 'blob:vault-test-1', download: 'insurance-card.jpg', connected: true }])
    expect(events).toEqual([
      `fetch:${FILE_C}`,
      'create:blob:vault-test-1',
      'click:insurance-card.jpg',
      'revoke:blob:vault-test-1',
    ])
    expect(downloadAuthorization(FILE_C)).toBe(`Bearer ${SESSION_TOKEN}`)
    expect(document.querySelector('a')).toBeNull()

    // A failed download creates no URL and never repeats the server's text.
    downloadReplies.push(() => jsonResponse(500, { error: 'tax-page-1.pdf could not be read' }))
    let mark = events.length
    await user.click(within(tax).getByRole('button', { name: 'Download tax-page-1.pdf' }))

    const failure = await within(tax).findByRole('alert')
    expect(failure).toHaveTextContent(VAULT_DOWNLOAD_ERROR)
    expect(failure).not.toHaveTextContent('could not be read')
    expect(events.slice(mark)).toEqual([`fetch:${FILE_A}`])

    await user.click(within(failure).getByRole('button', { name: 'Try download again' }))

    expect(await within(tax).findByText('Download started for tax-page-1.pdf.')).toBeInTheDocument()
    expect(within(tax).queryByRole('alert')).not.toBeInTheDocument()
    expect(events.slice(mark)).toEqual([
      `fetch:${FILE_A}`,
      `fetch:${FILE_A}`,
      'create:blob:vault-test-2',
      'click:tax-page-1.pdf',
      'revoke:blob:vault-test-2',
    ])

    // A failed preview shows no image, creates no URL, and retries inside the dialog.
    downloadReplies.push(() => jsonResponse(503, { error: 'insurance-card.jpg is unavailable' }))
    mark = events.length
    await user.click(within(card).getByRole('button', { name: 'Preview insurance-card.jpg' }))
    const dialog = screen.getByRole('dialog', { name: 'insurance-card.jpg' })

    const previewFailure = await within(dialog).findByRole('alert')
    expect(previewFailure).toHaveTextContent(VAULT_PREVIEW_ERROR)
    expect(previewFailure).not.toHaveTextContent('unavailable')
    expect(within(dialog).queryByRole('img')).toBeNull()
    expect(events.slice(mark)).toEqual([`fetch:${FILE_C}`])

    await user.click(within(dialog).getByRole('button', { name: 'Try preview again' }))

    expect(await within(dialog).findByRole('img', { name: 'Preview of insurance-card.jpg' }))
      .toHaveAttribute('src', 'blob:vault-test-3')
    expect(within(dialog).queryByRole('alert')).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Close preview' }))

    expect(revoked).toEqual(['blob:vault-test-1', 'blob:vault-test-2', 'blob:vault-test-3'])
    expect(created).toEqual(revoked)
    expect(clicks).toHaveLength(2)
    expectNoPersistentPlaintext()
  }, FLOW_TIMEOUT)

  it('locks when the page is hidden during a preview, revokes its URL once, and unlocks with no preview', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    await openCardPreview(user)
    expect(revoked).toEqual([])

    act(() => setVisibility('hidden'))

    expect(screen.getByText('Vault locked because this page was hidden.')).toBeInTheDocument()
    expect(screen.getByLabelText('Account password')).toBeInTheDocument()
    expect(revoked).toEqual(['blob:vault-test-1'])
    expectNoProtectedDisplay()
    expect(listCalls()).toHaveLength(2)

    // Showing the page again keeps it locked. The next unlock starts a session without the preview.
    act(() => setVisibility('visible'))
    expect(screen.getByLabelText('Account password')).toBeInTheDocument()
    await unlock(user)

    const card = await screen.findByRole('article', { name: 'Insurance card' })
    expect(await within(card).findByRole('button', { name: 'Preview insurance-card.jpg' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.querySelector('img, iframe, a')).toBeNull()
    expect(listCalls()).toHaveLength(4)
    expect(fileDownloads()).toEqual([FILE_C])
    expect(created).toEqual(['blob:vault-test-1'])
    expect(revoked).toEqual(['blob:vault-test-1'])
    expectNoPersistentPlaintext()
  }, FLOW_TIMEOUT)

  it('locks before any error when the session expires during a download from an open preview', async () => {
    // A non-auth 401 calls window.location.assign('/login') unless already there; jsdom cannot navigate.
    window.history.replaceState(null, '', '/login')
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const dialog = await openCardPreview(user)
    downloadReplies.push(() => jsonResponse(401, { error: 'Session expired' }))

    await user.click(within(dialog).getByRole('button', { name: 'Download insurance-card.jpg' }))

    expect(await screen.findByText('Vault locked because your account session ended.')).toBeInTheDocument()
    expect(screen.getByLabelText('Account password')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // The lock released the preview URL. The failed download created no URL and clicked no link.
    expect(events).toEqual([
      `fetch:${FILE_C}`,
      'create:blob:vault-test-1',
      `fetch:${FILE_C}`,
      'revoke:blob:vault-test-1',
    ])
    expect(clicks).toEqual([])
    expectNoProtectedDisplay()
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull()
    expect(listCalls()).toHaveLength(2)
  }, FLOW_TIMEOUT)

  it('confirms deletion with the linked-file count and reports success only after a retried 204', async () => {
    deleteReplies.push(() => jsonResponse(500, { error: 'Tax return 2025 was only partly deleted' }))
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
    expect(await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })).toBeInTheDocument()

    await user.click(within(tax).getByRole('button', { name: 'Delete Tax return 2025' }))

    const confirm = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(confirm).toHaveTextContent(
      'This vault item has 2 linked files. Deleting the item also deletes both files from encrypted storage.',
    )
    expect(confirm).not.toHaveTextContent(VAULT_DELETE_ONLY_FILE_NOTE)
    expect(mutationCalls()).toEqual(['POST /api/auth/login'])

    await user.click(within(confirm).getByRole('button', { name: 'Delete vault item' }))

    // An incomplete deletion claims nothing: the item and its files stay, with a quiet retry.
    const failure = await within(confirm).findByRole('alert')
    expect(failure).toHaveTextContent(VAULT_DELETE_ERROR)
    expect(failure).not.toHaveTextContent('only partly deleted')
    expect(screen.getByRole('article', { name: 'Tax return 2025' })).toBe(tax)
    expect(within(tax).getByRole('button', { name: 'Download tax-page-2.png' })).toBeInTheDocument()
    expect(screen.queryByText(VAULT_PAGE_ANNOUNCEMENTS.deleted)).not.toBeInTheDocument()

    await user.click(within(confirm).getByRole('button', { name: 'Try deleting again' }))

    await waitFor(() => expect(tax).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByText(VAULT_PAGE_ANNOUNCEMENTS.deleted)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/tax-page-[12]/)

    // A one-file item: its only file goes with the item. Keeping it deletes nothing.
    const card = screen.getByRole('article', { name: 'Insurance card' })
    const deleteCard = within(card).getByRole('button', { name: 'Delete Insurance card' })
    await user.click(deleteCard)

    const onlyFile = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(onlyFile).toHaveTextContent(
      'This vault item has 1 linked file. Deleting the item also deletes that file from encrypted storage.',
    )
    expect(within(onlyFile).getByText(VAULT_DELETE_ONLY_FILE_NOTE)).toBeInTheDocument()

    await user.click(within(onlyFile).getByRole('button', { name: 'Keep vault item' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Insurance card' })).toBe(card)
    await waitFor(() => expect(deleteCard).toHaveFocus())
    // One record DELETE per attempt. The backend removes the linked files in the same transaction.
    expect(mutationCalls()).toEqual([
      'POST /api/auth/login',
      `DELETE /api/records/vault_item/${TAX_ID}`,
      `DELETE /api/records/vault_item/${TAX_ID}`,
    ])
    expect(created).toEqual([])
  }, FLOW_TIMEOUT)

  it('credits encryption only to backend storage and describes the gate as a privacy check', async () => {
    const notices = [
      VAULT_STORAGE_NOTICE,
      VAULT_ACCESS_NOTICE,
      VAULT_GATE_NOTICE,
      VAULT_PRIVACY_NOTICE,
      VAULT_IDLE_NOTICE,
      VAULT_PREVIEW_ON_DEMAND_NOTE,
      VAULT_PREVIEW_RELEASE_NOTE,
      VAULT_DELETE_ONLY_FILE_NOTE,
      VAULT_CLEANUP_SESSION_NOTE,
    ]
    expectEncryptionOnlyInStorage(notices.flatMap(sentences))
    expect(VAULT_STORAGE_NOTICE).toMatch(/^After an authenticated upload, AES-256-GCM encryption/)
    expect(VAULT_STORAGE_NOTICE).toMatch(/at rest in backend storage\.$/)
    expect(VAULT_GATE_NOTICE).toMatch(/on-screen privacy check/)
    expect(VAULT_GATE_NOTICE).toMatch(/is not encryption/)

    const user = userEvent.setup()
    renderVault()

    // Locked: the gate says what it is before any vault data exists on the page.
    expect(screen.getByText(VAULT_GATE_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(VAULT_STORAGE_NOTICE)).toBeInTheDocument()
    expectEncryptionOnlyInStorage(sentences(pageText()))
    expectNoExtraControls()

    await unlock(user)
    const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
    expect(await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })).toBeInTheDocument()
    expect(screen.getByText(VAULT_GATE_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(VAULT_STORAGE_NOTICE)).toBeInTheDocument()
    expectEncryptionOnlyInStorage(sentences(pageText()))
    expectNoExtraControls()

    // The open preview and the delete confirmation add copy and controls. Neither credits the gate.
    const dialog = await openCardPreview(user)
    expectEncryptionOnlyInStorage(sentences(pageText()))
    expectNoExtraControls()
    await user.click(within(dialog).getByRole('button', { name: 'Close preview' }))

    await user.click(within(tax).getByRole('button', { name: 'Delete Tax return 2025' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(confirm).toHaveTextContent('Deleting the item also deletes both files from encrypted storage.')
    expectEncryptionOnlyInStorage(sentences(pageText()))
    expectNoExtraControls()
    await user.click(within(confirm).getByRole('button', { name: 'Keep vault item' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(mutationCalls()).toEqual(['POST /api/auth/login'])
    expect(revoked).toEqual(created)
  }, FLOW_TIMEOUT)
})
