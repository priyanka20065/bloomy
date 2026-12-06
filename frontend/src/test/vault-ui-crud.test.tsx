// Phase 8 task 15.8: page-level Vault CRUD, upload, toolbar, and form-failure flows through the
// unlocked Private Vault page. Every non-preview operation is reached with Tab and run from the keyboard.
// Requirements 9.10, 11.1, 11.2, 11.4, 11.5, 11.7, 11.8, 11.14, 11.15, 11.16, 16.3, 16.4, 16.5, 16.9
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VAULT_CLEANUP_DONE_STATUS, VAULT_CLEANUP_NOTICE_TITLE } from '../components/vault/VaultCleanupNotice'
import { VAULT_PAGE_ANNOUNCEMENTS } from '../components/vault/VaultUnlocked'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import type { FileMeta } from '../lib/filesApi'
import {
  VAULT_ADD_FILES_ERROR,
  VAULT_ARCHIVE_ERROR,
  VAULT_CLEANUP_ERROR,
  VAULT_CREATE_ERROR,
  VAULT_FAVORITE_ERROR,
  VAULT_ITEMS_LOAD_ERROR,
  VAULT_REMOVE_FILE_ERROR,
  VAULT_UPDATE_ERROR,
  VAULT_UPLOAD_ERROR,
} from '../lib/hooks/useVault'
import type { RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'
import { PrivateVault } from '../pages/PrivateVault'

type UserEventApi = ReturnType<typeof userEvent.setup>

const USER: User = { id: 'user-1', email: 'ana@example.com', name: 'Ana', profile: { onboardingCompleted: true } }
const TAX = 'Tax return 2025'
const CARD = 'Insurance card'
const SCAN = 'Chest scan'
/** Protected-looking server error text. Quiet errors never repeat it. */
const SERVER_DETAIL = 'passport-4521.pdf was rejected'

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const file = (name: string, type: string): File => new File([new Uint8Array([1, 2, 3])], name, { type })
const pdf = (name: string): File => file(name, 'application/pdf')

const record = (
  id: string,
  date: string | null,
  createdAt: string,
  data: VaultItemData,
): RecordView<VaultItemData> => ({ id, type: 'vault_item', clientId: null, date, data, createdAt, updatedAt: createdAt })

const meta = (id: string, originalName: string, contentType: string): FileMeta =>
  ({ id, purpose: 'vault', contentType, sizeBytes: 2048, originalName, createdAt: '2026-03-01T09:00:00Z' })

interface Deferred {
  promise: Promise<void>
  resolve(): void
}

function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

/** State of the in-memory Auth, Record, and Files API for one signed-in user. */
interface FakeServer {
  items: RecordView<VaultItemData>[]
  files: FileMeta[]
  /** Original names by file id, kept after deletion so the write log stays readable. */
  names: Map<string, string>
  /** Readable write log in request order. */
  writes: string[]
  /** Record data sent by every create or update, in request order. */
  bodies: VaultItemData[]
  /** `list:<purpose>` or `upload:<purpose>` for every file list and upload request. */
  purposes: string[]
  /** One-shot failures: `list`, `create`, `update`, `upload:<name>`, or `delete-file:<name>`. */
  failures: string[]
  /** One-shot holds keyed like failures. */
  holds: Map<string, Deferred>
  unexpected: string[]
  nextId: number
}

let server: FakeServer

function seedServer(): FakeServer {
  const files = [
    meta(uuid(1), 'tax-page-1.pdf', 'application/pdf'),
    meta(uuid(2), 'tax-page-2.png', 'image/png'),
    meta(uuid(3), 'insurance-card.jpg', 'image/jpeg'),
    meta(uuid(4), 'chest-scan.pdf', 'application/pdf'),
  ]
  const items = [
    record(uuid(101), '2026-03-01', '2026-03-02T09:00:00Z', {
      title: TAX, category: 'bill', provider: 'Riverside Accounting', tags: ['taxes'],
      favorite: false, archived: false, fileIds: [uuid(1), uuid(2)],
    }),
    record(uuid(102), null, '2026-02-01T09:00:00Z', {
      title: CARD, category: 'insurance', provider: 'Northwind Health', tags: ['coverage'],
      favorite: true, archived: false, fileIds: [uuid(3)],
    }),
    record(uuid(103), '2025-11-03', '2025-11-04T09:00:00Z', {
      title: SCAN, category: 'scan', notes: 'Follow-up at Riverside Clinic',
      favorite: false, archived: true, fileIds: [uuid(4)],
    }),
  ]
  return {
    items,
    files,
    names: new Map(files.map(({ id, originalName }) => [id, originalName])),
    writes: [],
    bodies: [],
    purposes: [],
    failures: [],
    holds: new Map(),
    unexpected: [],
    nextId: 500,
  }
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** Consumes one matching one-shot failure. */
function failNow(key: string): boolean {
  const index = server.failures.indexOf(key)
  if (index >= 0) server.failures.splice(index, 1)
  return index >= 0
}

/** Waits on, and consumes, one matching one-shot hold. */
async function holdFor(key: string): Promise<void> {
  const hold = server.holds.get(key)
  server.holds.delete(key)
  await hold?.promise
}

const fileNames = (ids: readonly string[]): string =>
  ids.map((id) => server.names.get(id) ?? id).join(', ')

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(requestUrl(input), 'http://localhost')
  const method = init?.method ?? 'GET'
  const route = `${method} ${url.pathname}`
  const recordId = /^\/api\/records\/vault_item\/([^/]+)$/.exec(url.pathname)?.[1]
  const fileId = /^\/api\/files\/([^/]+)$/.exec(url.pathname)?.[1]
  const serverError = () => json(500, { error: SERVER_DETAIL })

  if (route === 'POST /api/auth/login') {
    return json(200, { token: 'discarded-reauthentication-token', user: USER })
  }
  if (route === 'GET /api/records/vault_item') {
    await holdFor('list')
    return failNow('list') ? serverError() : json(200, server.items)
  }
  if (route === 'GET /api/files') {
    const purpose = url.searchParams.get('purpose')
    server.purposes.push(`list:${purpose}`)
    return json(200, server.files.filter((entry) => entry.purpose === purpose))
  }
  if (route === 'POST /api/files' && init?.body instanceof FormData) {
    const picked = init.body.get('file')
    const purpose = String(init.body.get('purpose'))
    const name = picked !== null && typeof picked !== 'string' ? picked.name : 'missing file'
    server.purposes.push(`upload:${purpose}`)
    server.writes.push(`upload ${name}`)
    await holdFor(`upload:${name}`)
    if (failNow(`upload:${name}`) || picked === null || typeof picked === 'string') {
      return json(400, { error: SERVER_DETAIL })
    }
    const uploaded: FileMeta = {
      id: uuid(server.nextId++),
      purpose,
      contentType: picked.type,
      sizeBytes: picked.size,
      originalName: name,
      createdAt: '2026-03-20T09:00:00Z',
    }
    server.files.push(uploaded)
    server.names.set(uploaded.id, name)
    return json(201, uploaded)
  }
  if (method === 'DELETE' && fileId !== undefined) {
    const name = server.names.get(fileId) ?? fileId
    server.writes.push(`delete-file ${name}`)
    if (failNow(`delete-file:${name}`)) return serverError()
    server.files = server.files.filter(({ id }) => id !== fileId)
    return new Response(null, { status: 204 })
  }
  if (route === 'POST /api/records/vault_item' || (method === 'PUT' && recordId !== undefined)) {
    const kind = method === 'POST' ? 'create' : 'update'
    const body = JSON.parse(String(init?.body)) as { date: string | null; data: VaultItemData }
    server.writes.push(`${kind} ${body.data.title} [${fileNames(body.data.fileIds)}]`)
    server.bodies.push(body.data)
    if (failNow(kind)) return serverError()
    if (kind === 'create') {
      const created = record(uuid(server.nextId++), body.date, '2026-03-20T10:00:00Z', body.data)
      server.items.push(created)
      return json(200, created)
    }
    const index = server.items.findIndex(({ id }) => id === recordId)
    if (index < 0) return json(404, { error: 'Not found' })
    server.items[index] = { ...server.items[index], date: body.date, data: body.data }
    return json(200, server.items[index])
  }
  if (method === 'DELETE' && recordId !== undefined) {
    // Like the backend transaction: the item and its linked files that no other item uses.
    const removed = server.items.find(({ id }) => id === recordId)
    server.writes.push(`delete ${removed?.data.title ?? recordId}`)
    server.items = server.items.filter(({ id }) => id !== recordId)
    const stillLinked = new Set(server.items.flatMap(({ data }) => data.fileIds))
    server.files = server.files.filter(({ id }) => stillLinked.has(id) || !removed?.data.fileIds.includes(id))
    return new Response(null, { status: 204 })
  }
  server.unexpected.push(route)
  return json(500, { error: `Unexpected ${route}` })
})

/** Requests for Vault records or Vault files of any kind. */
const protectedRequests = (): number =>
  fetchMock.mock.calls.filter(([input]) =>
    /^\/api\/(records\/vault_item|files)/.test(new URL(requestUrl(input), 'http://localhost').pathname)).length

function renderVault(): void {
  render(
    <AuthProvider>
      <PrivateVault />
    </AuthProvider>,
  )
}

/** Unlocks with the fake account login. No protected request precedes verification. */
async function unlock(user: UserEventApi): Promise<void> {
  expect(protectedRequests()).toBe(0)
  await user.type(screen.getByLabelText('Account password'), 'correct-password')
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  await screen.findByText('Vault unlocked.')
}

/** Moves focus with Tab alone until the target has it, as a keyboard-only user would. */
async function tabTo(user: UserEventApi, target: HTMLElement): Promise<void> {
  for (let presses = 0; presses < 80 && document.activeElement !== target; presses += 1) {
    await user.tab()
  }
  expect(target).toHaveFocus()
}

/** Reaches a control with Tab, then activates it from the keyboard. */
async function press(user: UserEventApi, target: HTMLElement, key = '{Enter}'): Promise<void> {
  await tabTo(user, target)
  await user.keyboard(key)
}

/** Card titles in rendered order, which is the page's search/filter/sort projection. */
const titles = (): string[] =>
  screen.queryAllByRole('article').map((article) =>
    within(article).getByRole('heading', { level: 4 }).textContent ?? '')

/** Opens the create dialog from the toolbar and fills its details and files. */
async function startCreate(user: UserEventApi, files: File[]): Promise<HTMLElement> {
  await press(user, screen.getByRole('button', { name: 'Add document' }))
  const editor = screen.getByRole('dialog', { name: 'Add vault item' })
  expect(within(editor).getByRole('textbox', { name: /Title/ })).toHaveFocus()
  await user.keyboard('Clinic letter')
  await user.tab()
  await user.selectOptions(within(editor).getByRole('combobox', { name: /Category/ }), 'report')
  await tabTo(user, within(editor).getByRole('textbox', { name: 'Provider' }))
  await user.keyboard('City Clinic')
  const picker = within(editor).getByLabelText(/Choose files/)
  await tabTo(user, picker)
  await user.upload(picker, files)
  return editor
}

function expectDraftKept(editor: HTMLElement): void {
  expect(within(editor).getByRole('textbox', { name: /Title/ })).toHaveValue('Clinic letter')
  expect(within(editor).getByRole('combobox', { name: /Category/ })).toHaveValue('report')
  expect(within(editor).getByRole('textbox', { name: 'Provider' })).toHaveValue('City Clinic')
  expect(within(within(editor).getByRole('list', { name: 'Selected files' })).getAllByRole('listitem'))
    .toHaveLength(2)
}

/** Each flow presses Tab dozens of times through userEvent, which is slow under full-suite load. */
const FLOW_TIMEOUT = 20_000

/** Roles of the elements showing a message: the page notice has none, the live region is a status. */
const messageRoles = (message: string): Array<string | null> =>
  screen.queryAllByText(message).map((node) => node.getAttribute('role'))

describe('Private Vault page CRUD, upload, toolbar, and form failures', () => {
  beforeEach(() => {
    server = seedServer()
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.setItem(TOKEN_KEY, 'current-session-token')
    localStorage.setItem(USER_KEY, JSON.stringify(USER))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    // Every file list and upload used purpose=vault, and nothing outside the Vault APIs was called.
    expect(server.purposes.length).toBeGreaterThan(0)
    expect(server.purposes.filter((entry) => !entry.endsWith(':vault'))).toEqual([])
    expect(server.unexpected).toEqual([])
  })

  it('walks locked, loading, error, empty, and populated states while creating a multi-file item', async () => {
    server.items = []
    server.files = []
    const listHold = deferred()
    const secondUpload = deferred()
    server.holds.set('list', listHold)
    server.failures.push('list')
    const user = userEvent.setup()
    renderVault()

    expect(screen.getByLabelText('Account password')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Documents' })).not.toBeInTheDocument()
    await unlock(user)

    expect(await screen.findByRole('status', { name: 'Loading vault documents' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument()

    await act(async () => listHold.resolve())
    const failure = await screen.findByRole('alert')
    expect(failure).toHaveTextContent(VAULT_ITEMS_LOAD_ERROR)
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument()
    await press(user, within(failure).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('No documents yet')).toBeInTheDocument()
    const add = screen.getByRole('button', { name: 'Add document' })
    const editor = await startCreate(user, [pdf('letter-1.pdf'), file('letter-2.png', 'image/png')])
    server.holds.set('upload:letter-2.png', secondUpload)
    await press(user, within(editor).getByRole('button', { name: 'Save vault item' }))

    // Files upload one at a time, and the record waits for every upload.
    expect(await within(editor).findByText('Uploading file 2 of 2: letter-2.png.')).toBeInTheDocument()
    expect(within(editor).getByRole('progressbar', { name: 'Upload progress' }))
      .toHaveAttribute('aria-valuenow', '50')
    expect(server.writes).toEqual(['upload letter-1.pdf', 'upload letter-2.png'])
    expect(screen.getByText('No documents yet')).toBeInTheDocument()

    await act(async () => secondUpload.resolve())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText(VAULT_PAGE_ANNOUNCEMENTS.created)).toHaveAttribute('aria-live', 'polite')
    const created = screen.getByRole('article', { name: 'Clinic letter' })
    expect(within(created).getByText('2 files')).toBeInTheDocument()
    expect(within(created).getByText('City Clinic')).toBeInTheDocument()
    expect(within(created).getByRole('button', { name: 'Preview letter-1.pdf' })).toBeInTheDocument()
    expect(within(created).getByRole('button', { name: 'Download letter-2.png' })).toBeInTheDocument()
    expect(screen.getByText('Showing 1 of 1 document')).toBeInTheDocument()
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument()
    await waitFor(() => expect(add).toHaveFocus())
    expect(server.writes).toEqual([
      'upload letter-1.pdf',
      'upload letter-2.png',
      'create Clinic letter [letter-1.pdf, letter-2.png]',
    ])
    expect(server.purposes.filter((entry) => entry.startsWith('upload'))).toEqual(['upload:vault', 'upload:vault'])
    expect(document.body).not.toHaveTextContent(SERVER_DETAIL)
  }, FLOW_TIMEOUT)

  it('keeps the create draft through upload and save failures, names only the failed file, and retries cleanup', async () => {
    // First save: the second upload fails, and deleting the first, now unlinked, upload fails too.
    server.failures.push('upload:letter-2.pdf', 'delete-file:letter-1.pdf')
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    await screen.findByRole('article', { name: TAX })

    const editor = await startCreate(user, [pdf('letter-1.pdf'), pdf('letter-2.pdf')])
    const save = within(editor).getByRole('button', { name: 'Save vault item' })
    await press(user, save)

    expect(await within(editor).findByText(VAULT_UPLOAD_ERROR)).toBeVisible()
    expect(within(editor).getByText(/File not uploaded:/)).toHaveTextContent('File not uploaded: letter-2.pdf')
    const notice = await screen.findByRole('region', { name: VAULT_CLEANUP_NOTICE_TITLE })
    expect(notice).toHaveTextContent('1 file is no longer linked to a vault item')
    expect(notice).not.toHaveTextContent('letter-1.pdf')
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled'))
    expectDraftKept(editor)
    for (const hidden of [TAX, CARD, 'tax-page-1.pdf', 'insurance-card.jpg', SERVER_DETAIL]) {
      expect(editor).not.toHaveTextContent(hidden)
    }

    // Second save: both uploads succeed, the record save fails, and both new uploads are deleted.
    server.failures.push('create')
    expect(save).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(await within(editor).findByText(VAULT_CREATE_ERROR)).toBeVisible()
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled'))
    expect(within(editor).queryByText(/File not uploaded:/)).not.toBeInTheDocument()
    expectDraftKept(editor)

    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(within(screen.getByRole('article', { name: 'Clinic letter' })).getByText('2 files')).toBeInTheDocument()

    // The page keeps the orphan in memory: one failed retry shows its own error, the next one succeeds.
    server.failures.push('delete-file:letter-1.pdf')
    const retry = within(notice).getByRole('button', { name: 'Retry cleanup' })
    await press(user, retry)
    expect(await within(notice).findByRole('alert')).toHaveTextContent(VAULT_CLEANUP_ERROR)
    expect(retry).toHaveFocus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(notice).not.toBeInTheDocument())
    expect(screen.getByText(VAULT_CLEANUP_DONE_STATUS)).toHaveAttribute('role', 'status')

    expect(server.writes).toEqual([
      'upload letter-1.pdf',
      'upload letter-2.pdf',
      'delete-file letter-1.pdf',
      'upload letter-1.pdf',
      'upload letter-2.pdf',
      'create Clinic letter [letter-1.pdf, letter-2.pdf]',
      'delete-file letter-1.pdf',
      'delete-file letter-2.pdf',
      'upload letter-1.pdf',
      'upload letter-2.pdf',
      'create Clinic letter [letter-1.pdf, letter-2.pdf]',
      'delete-file letter-1.pdf',
      'delete-file letter-1.pdf',
    ])
    // No orphan remains, and no file that existed before this session was touched.
    expect(server.files.map(({ originalName }) => originalName)).toEqual([
      'tax-page-1.pdf', 'tax-page-2.png', 'insurance-card.jpg', 'chest-scan.pdf', 'letter-1.pdf', 'letter-2.pdf',
    ])
    expect(document.body).not.toHaveTextContent(SERVER_DETAIL)
  }, FLOW_TIMEOUT)

  it('preflights added files, uploads them before saving the list, and saves a reduced list before deleting', async () => {
    server.failures.push('update')
    const user = userEvent.setup({ applyAccept: false })
    renderVault()
    await unlock(user)
    const card = await screen.findByRole('article', { name: TAX })
    await press(user, within(card).getByRole('button', { name: `Edit ${TAX}` }))
    const editor = screen.getByRole('dialog', { name: 'Edit vault item' })

    const picker = within(editor).getByLabelText('Add files')
    await tabTo(user, picker)
    await user.upload(picker, [file('notes.txt', 'text/plain'), pdf('receipt.pdf')])
    expect(within(editor).getByRole('alert', { name: 'This file was not added' }))
      .toHaveTextContent('notes.txt: Choose a JPEG, PNG, WebP, or PDF file.')
    expect(within(editor).getByText('2 of 10 files linked. 1 file selected to add.')).toBeInTheDocument()
    expect(server.writes).toEqual([])

    // The longer list fails to save: only the new upload is deleted and the selection stays.
    const add = within(editor).getByRole('button', { name: 'Add 1 file' })
    await press(user, add)
    expect(await within(editor).findByText(VAULT_ADD_FILES_ERROR)).toBeVisible()
    await waitFor(() => expect(add).not.toHaveAttribute('aria-disabled'))
    expect(within(card).getByText('2 files')).toBeInTheDocument()
    expect(within(within(editor).getByRole('list', { name: 'Files to add' })).getByText('receipt.pdf'))
      .toBeInTheDocument()

    await user.keyboard('{Enter}')
    expect(await within(editor).findByText('1 file added to this vault item.')).toBeInTheDocument()
    expect(within(card).getByText('3 files')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Download receipt.pdf' })).toBeInTheDocument()

    // Removing one of several files: a failed save keeps the file, then the retry saves before deleting.
    server.failures.push('update')
    await press(user, within(editor).getByRole('button', { name: 'Remove tax-page-1.pdf' }))
    await waitFor(() => expect(within(editor).getByRole('button', { name: 'Remove file' })).toHaveFocus())
    await user.keyboard('{Enter}')
    expect(await within(editor).findByText(VAULT_REMOVE_FILE_ERROR)).toBeVisible()
    await waitFor(() => expect(within(editor).getByRole('button', { name: 'Remove tax-page-1.pdf' })).toHaveFocus())
    expect(within(card).getByText('3 files')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(within(editor).getByRole('button', { name: 'Remove file' })).toHaveFocus())
    await user.keyboard('{Enter}')
    expect(await within(editor).findByText('File removed from this vault item.')).toBeInTheDocument()
    expect(within(card).getByText('2 files')).toBeInTheDocument()
    expect(within(card).queryByText('tax-page-1.pdf')).not.toBeInTheDocument()

    // Editor errors stay in the editor: closing it leaves no page-level error behind.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(server.writes).toEqual([
      'upload receipt.pdf',
      `update ${TAX} [tax-page-1.pdf, tax-page-2.png, receipt.pdf]`,
      'delete-file receipt.pdf',
      'upload receipt.pdf',
      `update ${TAX} [tax-page-1.pdf, tax-page-2.png, receipt.pdf]`,
      `update ${TAX} [tax-page-2.png, receipt.pdf]`,
      `update ${TAX} [tax-page-2.png, receipt.pdf]`,
      'delete-file tax-page-1.pdf',
    ])
    expect(server.files.map(({ originalName }) => originalName))
      .toEqual(['tax-page-2.png', 'insurance-card.jpg', 'chest-scan.pdf', 'receipt.pdf'])
  }, FLOW_TIMEOUT)

  it('sends removal of the only file to the page delete confirmation, which deletes the item by keyboard', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const card = await screen.findByRole('article', { name: CARD })
    await press(user, within(card).getByRole('button', { name: `Edit ${CARD}` }))
    const editor = screen.getByRole('dialog', { name: 'Edit vault item' })

    // A vault item never becomes a zero-file item: no request, only the way to delete the item.
    await press(user, within(editor).getByRole('button', { name: 'Remove insurance-card.jpg' }))
    const deleteFromEditor = await within(editor).findByRole('button', { name: 'Delete vault item' })
    await waitFor(() => expect(deleteFromEditor).toHaveFocus())
    expect(server.writes).toEqual([])

    await user.keyboard('{Enter}')
    expect(editor).not.toBeInTheDocument()
    const confirm = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(confirm).toHaveTextContent('This vault item has 1 linked file.')
    await waitFor(() => expect(within(confirm).getByRole('button', { name: 'Keep vault item' })).toHaveFocus())
    await press(user, within(confirm).getByRole('button', { name: 'Delete vault item' }))

    await waitFor(() => expect(card).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByText(VAULT_PAGE_ANNOUNCEMENTS.deleted)).toBeInTheDocument()
    expect(titles()).toEqual([TAX, SCAN])
    expect(server.writes).toEqual([`delete ${CARD}`])
    expect(server.files.map(({ originalName }) => originalName)).not.toContain('insurance-card.jpg')
  }, FLOW_TIMEOUT)

  it('favorites, unfavorites, archives, and restores by keyboard with quiet, action-specific page errors', async () => {
    server.failures.push('update')
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const card = await screen.findByRole('article', { name: TAX })
    const status = () => within(card).getByRole('list', { name: 'Document status' })

    // A failed favorite save keeps the saved state; the page notice and live region name the action.
    const favorite = within(card).getByRole('button', { name: `Favorite ${TAX}` })
    await press(user, favorite)
    await waitFor(() => expect(messageRoles(VAULT_FAVORITE_ERROR)).toEqual([null, 'status']))
    expect(favorite).toHaveAccessibleName(`Favorite ${TAX}`)
    expect(status()).not.toHaveTextContent('Favorite')
    expect(document.body).not.toHaveTextContent(SERVER_DETAIL)
    await press(user, screen.getByRole('button', { name: 'Dismiss' }))
    expect(messageRoles(VAULT_FAVORITE_ERROR)).toEqual([])
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus())

    await press(user, favorite)
    const live = await screen.findByText(VAULT_PAGE_ANNOUNCEMENTS.favorited)
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(favorite).toHaveAccessibleName(`Unfavorite ${TAX}`)
    expect(status()).toHaveTextContent('Favorite')
    await user.keyboard(' ')
    await waitFor(() => expect(live).toHaveTextContent(VAULT_PAGE_ANNOUNCEMENTS.unfavorited))
    expect(status()).not.toHaveTextContent('Favorite')

    // An archive failure shows the archive message only, and the same control retries it.
    server.failures.push('update')
    const archive = within(card).getByRole('button', { name: `Archive ${TAX}` })
    await press(user, archive)
    await waitFor(() => expect(messageRoles(VAULT_ARCHIVE_ERROR)).toEqual([null, 'status']))
    expect(messageRoles(VAULT_FAVORITE_ERROR)).toEqual([])
    expect(status()).not.toHaveTextContent('Archived')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(live).toHaveTextContent(VAULT_PAGE_ANNOUNCEMENTS.archived))
    expect(messageRoles(VAULT_ARCHIVE_ERROR)).toEqual([])
    expect(archive).toHaveAccessibleName(`Restore ${TAX}`)
    expect(status()).toHaveTextContent('Archived')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(live).toHaveTextContent(VAULT_PAGE_ANNOUNCEMENTS.restored))
    expect(archive).toHaveAccessibleName(`Archive ${TAX}`)
    expect(status()).not.toHaveTextContent('Archived')
    expect(server.bodies.map((data) => [data.favorite, data.archived])).toEqual([
      [true, false], [true, false], [false, false], [false, true], [false, true], [false, false],
    ])
  }, FLOW_TIMEOUT)

  it('searches, filters, and sorts, keeps a failed edit draft, and drops a saved edit that stops matching', async () => {
    server.failures.push('update')
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    await screen.findByRole('article', { name: TAX })
    expect(titles()).toEqual([TAX, SCAN, CARD])

    await tabTo(user, screen.getByRole('searchbox', { name: 'Search documents' }))
    await user.keyboard('RIVERSIDE')
    expect(titles()).toEqual([TAX, SCAN])
    expect(screen.getByText('Showing 2 of 3 documents')).toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Title, A to Z')
    expect(titles()).toEqual([SCAN, TAX])
    await user.selectOptions(screen.getByRole('combobox', { name: 'Archive status' }), 'Current only')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tag' }), 'taxes')
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-01-01' } })
    expect(titles()).toEqual([TAX])

    const card = screen.getByRole('article', { name: TAX })
    await press(user, within(card).getByRole('button', { name: `Edit ${TAX}` }))
    const editor = screen.getByRole('dialog', { name: 'Edit vault item' })
    const title = within(editor).getByRole('textbox', { name: /Title/ })
    expect(title).toHaveFocus()
    await user.keyboard('{End}, signed')
    await press(user, within(editor).getByRole('button', { name: 'Remove tag taxes' }))
    const save = within(editor).getByRole('button', { name: 'Save changes' })
    await press(user, save)

    // The failed save keeps the draft in the dialog; the last saved card stays in the results.
    expect(await within(editor).findByText(VAULT_UPDATE_ERROR)).toBeVisible()
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled'))
    expect(title).toHaveValue(`${TAX}, signed`)
    expect(within(editor).queryByRole('button', { name: 'Remove tag taxes' })).not.toBeInTheDocument()
    expect(titles()).toEqual([TAX])
    expect(within(card).getByRole('list', { name: 'Tags' })).toHaveTextContent('taxes')
    expect(screen.queryByText(VAULT_PAGE_ANNOUNCEMENTS.updated)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()

    // The saved edit no longer has the filtered tag, so it leaves the results with focus kept on the page.
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText(VAULT_PAGE_ANNOUNCEMENTS.updated)).toBeInTheDocument()
    expect(titles()).toEqual([])
    expect(screen.getByRole('heading', { name: 'No documents match' })).toBeInTheDocument()
    expect(screen.getByText('Showing 0 of 3 documents')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus())

    const results = screen.getByRole('region', { name: 'Documents' })
    await press(user, within(results).getByRole('button', { name: 'Clear filters' }))
    expect(titles()).toEqual([SCAN, CARD, `${TAX}, signed`])
    await user.selectOptions(screen.getByRole('combobox', { name: 'Favorites' }), 'Favorites only')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Insurance')
    expect(titles()).toEqual([CARD])
    expect(server.writes).toEqual([
      `update ${TAX}, signed [tax-page-1.pdf, tax-page-2.png]`,
      `update ${TAX}, signed [tax-page-1.pdf, tax-page-2.png]`,
    ])
    expect(server.bodies[1]).toMatchObject({ title: `${TAX}, signed`, provider: 'Riverside Accounting' })
    expect(server.bodies[1]).not.toHaveProperty('tags')
  }, FLOW_TIMEOUT)
})
