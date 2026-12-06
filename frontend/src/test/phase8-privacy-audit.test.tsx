// Phase 8 task 17.4: browser-persistence privacy audit across the Medicines, Medical History, and
// Private Vault pages. Each flow runs under spies over Web Storage, IndexedDB, the History API, the
// console, and every request body, and ends with only the main auth session keys in storage.
// Requirements 10.8, 10.9, 10.18, 10.19, 11.21, 14.7, 14.8, 14.10
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import type { FileMeta } from '../lib/filesApi'
import type { RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'
import { MedicalHistory } from '../pages/MedicalHistory'
import { Medicines } from '../pages/Medicines'
import { PrivateVault } from '../pages/PrivateVault'

type Row = RecordView<Record<string, unknown>>
interface Call { method: string; url: string; body: string | null; form: FormData | null }
type Handler = (method: string, url: URL, call: Call) => Response | undefined | Promise<Response | undefined>

const USER: User = { id: 'user-1', email: 'ana@example.com', name: 'Ana', profile: { onboardingCompleted: true } }
const SESSION_TOKEN = 'main-session-token'
const REAUTH_TOKEN = 'discarded-reauthentication-token'
const PASSWORD = 'correct-horse-password'
const WRONG_PASSWORD = 'wrong-battery-password'
const PLAINTEXT = 'FILE-PLAINTEXT-7f3a9c'
const AUTH_KEYS = [TOKEN_KEY, USER_KEY].sort()
const SEEDED_TITLE = 'Passport renewal'
const SEEDED_TAG = 'policy-tag-secret'
const SEEDED_FILE = 'insurance-card.jpg'
const NEW_TITLE = 'Clinic letter secret'
const NEW_FILE = 'secret-scan.png'
const VAULT_SECRETS = [SEEDED_TITLE, SEEDED_TAG, SEEDED_FILE, NEW_TITLE, NEW_FILE, PLAINTEXT, 'blob:']

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
const uuid = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const row = (type: string, id: string, data: Record<string, unknown>, date: string | null = null): Row => ({
  id, type, clientId: null, date, data, createdAt: '2026-03-01T09:00:00Z', updatedAt: '2026-03-01T09:00:00Z',
})

let calls: Call[] = []

/** Records every request, then answers it with the flow's in-memory API. */
function installFetch(handler: Handler): void {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = requestUrl(input)
    const method = init?.method ?? 'GET'
    const call: Call = {
      method,
      url: raw,
      body: typeof init?.body === 'string' ? init.body : null,
      form: init?.body instanceof FormData ? init.body : null,
    }
    calls.push(call)
    return (await handler(method, new URL(raw, 'http://localhost'), call)) ?? json({ error: 'Unexpected' }, 404)
  }))
}

/** A generic Record store: lists by type, creates on POST, and merges profile patches. */
function recordHandler(store: Record<string, Row[]>): Handler {
  let created = 0
  return (method, url, call) => {
    if (url.pathname === '/api/me/profile' && method === 'PATCH') {
      const patch = JSON.parse(call.body ?? '{}') as Record<string, unknown>
      return json({ ...USER, profile: { ...USER.profile, ...patch } })
    }
    const type = /^\/api\/records\/([a-z_]+)$/.exec(url.pathname)?.[1]
    if (type === undefined) return undefined
    if (method === 'GET') return json(store[type] ?? [])
    if (method !== 'POST') return undefined
    const body = JSON.parse(call.body ?? '{}') as { clientId?: string; date?: string | null; data: Record<string, unknown> }
    created += 1
    const saved = { ...row(type, uuid(900 + created), body.data, body.date ?? null), clientId: body.clientId ?? null }
    ;(store[type] ??= []).push(saved)
    return json(saved)
  }
}

// ---- Browser spies ---------------------------------------------------------------------------

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
let setItemSpy: MockInstance<Storage['setItem']>
let pushSpy: MockInstance<History['pushState']>
let replaceSpy: MockInstance<History['replaceState']>
let consoleSpies: MockInstance[] = []
let indexedDbSpy: { open: ReturnType<typeof vi.fn>; deleteDatabase: ReturnType<typeof vi.fn> }
let startHref = ''

function startAudit(): void {
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
  pushSpy = vi.spyOn(window.history, 'pushState')
  replaceSpy = vi.spyOn(window.history, 'replaceState')
  consoleSpies = CONSOLE_METHODS.map((name) => vi.spyOn(console, name))
  indexedDbSpy = { open: vi.fn(), deleteDatabase: vi.fn() }
  vi.stubGlobal('indexedDB', indexedDbSpy)
  startHref = window.location.href
}

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return `${value.message}\n${value.stack ?? ''}`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

const storageKeys = (storage: Storage): string[] =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '').sort()

const storageDump = (storage: Storage): string =>
  storageKeys(storage).map((key) => `${key}=${storage.getItem(key) ?? ''}`).join('\n')

/**
 * Asserts no secret reached Web Storage (written or remaining), IndexedDB, the History API, the
 * address bar, or the console, and that storage holds exactly the main auth session keys.
 */
function expectNothingPersisted(secrets: readonly string[]): void {
  const persisted = [
    ...setItemSpy.mock.calls.map(([key, value]) => `${key}=${value}`),
    storageDump(localStorage),
    storageDump(sessionStorage),
  ].join('\n')
  const urls = [
    ...pushSpy.mock.calls.map((args) => args.map(text).join(' ')),
    ...replaceSpy.mock.calls.map((args) => args.map(text).join(' ')),
    window.location.href,
  ].join('\n')
  const logs = consoleSpies.flatMap((spy) => spy.mock.calls.map((args) => args.map(text).join(' '))).join('\n')
  for (const secret of [PASSWORD, WRONG_PASSWORD, REAUTH_TOKEN, PLAINTEXT, 'blob:', ...secrets]) {
    expect(persisted).not.toContain(secret)
    expect(urls).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
  // No Vault_Session flag, unlock state, or protected cleanup detail is written under any key.
  expect(persisted).not.toMatch(/vault|unlock|cleanup/i)
  expect(setItemSpy.mock.calls.map(([key]) => key).every((key) => AUTH_KEYS.includes(key))).toBe(true)
  expect(indexedDbSpy.open).not.toHaveBeenCalled()
  expect(indexedDbSpy.deleteDatabase).not.toHaveBeenCalled()
  expect(pushSpy).not.toHaveBeenCalled()
  expect(replaceSpy).not.toHaveBeenCalled()
  expect(window.location.href).toBe(startHref)
  expect(window.location.search).toBe('')
  expect(storageKeys(localStorage)).toEqual(AUTH_KEYS)
  expect(Object.keys(localStorage).sort()).toEqual(AUTH_KEYS)
  expect(storageKeys(sessionStorage)).toEqual([])
  expect(localStorage.getItem(TOKEN_KEY)).toBe(SESSION_TOKEN)
}

/** Record payloads and request URLs carry no password, File_Plaintext, or Object_URL. */
function expectCleanRequests(): void {
  for (const call of calls) {
    const isReauth = call.method === 'POST' && call.url === '/api/auth/login'
    for (const secret of [PASSWORD, WRONG_PASSWORD]) {
      expect(call.url).not.toContain(secret)
      if (!isReauth) expect(call.body ?? '').not.toContain(secret)
    }
    expect(call.url).not.toContain('blob:')
    if (call.url.startsWith('/api/records/')) {
      for (const secret of [PLAINTEXT, 'blob:', REAUTH_TOKEN]) expect(call.body ?? '').not.toContain(secret)
    }
  }
}

const nativeCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const nativeRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
let created: string[] = []
let revoked: string[] = []

function setUrlMethod(name: 'createObjectURL' | 'revokeObjectURL', descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(URL, name)
  else Object.defineProperty(URL, name, descriptor)
}

beforeEach(() => {
  calls = []
  created = []
  revoked = []
  setUrlMethod('createObjectURL', {
    configurable: true,
    writable: true,
    value: () => {
      const url = `blob:audit-${created.length + 1}`
      created.push(url)
      return url
    },
  })
  setUrlMethod('revokeObjectURL', { configurable: true, writable: true, value: (url: string) => { revoked.push(url) } })
  localStorage.setItem(TOKEN_KEY, SESSION_TOKEN)
  localStorage.setItem(USER_KEY, JSON.stringify(USER))
})

afterEach(() => {
  setUrlMethod('createObjectURL', nativeCreate)
  setUrlMethod('revokeObjectURL', nativeRevoke)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const withCare = (page: ReactElement, path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <AuthProvider>
      <BunnyBusProvider bus={createReactionBus()}>{page}</BunnyBusProvider>
    </AuthProvider>
  </MemoryRouter>
)

// ---- Flows -----------------------------------------------------------------------------------

describe('Phase 8 browser-persistence privacy audit', () => {
  it('Medicines: adding a medicine and logging a dose persist nothing beyond the auth session', async () => {
    const store: Record<string, Row[]> = {
      medicine: [row('medicine', uuid(1), {
        name: 'Evening tea', kind: 'supplement', scheduleMode: 'as_needed', status: 'active',
      })],
      medicine_log: [],
    }
    installFetch(recordHandler(store))
    startAudit()
    const user = userEvent.setup()
    const mounted = render(withCare(<Medicines />, '/health/medicines'))

    await user.click(await screen.findByRole('button', { name: 'Add medicine' }))
    const dialog = screen.getByRole('dialog', { name: 'Add medicine' })
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'Iron secret-med')
    fireEvent.change(within(dialog).getByLabelText('Routine time 1'), { target: { value: '08:00' } })
    await user.click(within(dialog).getByRole('button', { name: 'Save medicine' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const asNeeded = screen.getByRole('region', { name: 'As-needed medicines' })
    await user.click(within(asNeeded).getByRole('button', { name: 'Log taken now for Evening tea' }))
    await waitFor(() => expect(store.medicine_log).toHaveLength(1))
    mounted.unmount()

    expect(calls.filter((call) => call.method === 'POST').map((call) => call.url))
      .toEqual(['/api/records/medicine', '/api/records/medicine_log'])
    // The storage spy is live: the only write is the existing auth user key gaining structuredMedicines.
    expect(setItemSpy).toHaveBeenCalledWith(USER_KEY, expect.stringContaining('"structuredMedicines":true'))
    expectNothingPersisted(['Iron secret-med', 'Evening tea', uuid(1)])
    expectCleanRequests()
  })

  it('Medical History: adding an entry persists nothing beyond the auth session', async () => {
    const store: Record<string, Row[]> = { medical_history: [] }
    installFetch(recordHandler(store))
    startAudit()
    const user = userEvent.setup()
    const mounted = render(withCare(<MedicalHistory />, '/health/medical-history'))

    await user.click(await screen.findByRole('button', { name: 'Add history item' }))
    const dialog = screen.getByRole('dialog', { name: 'Add history item' })
    await user.type(within(dialog).getByRole('textbox', { name: /Title/ }), 'Seasonal asthma secret')
    await user.click(within(dialog).getByRole('button', { name: 'Save history item' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(store.medical_history).toHaveLength(1)
    mounted.unmount()

    expectNothingPersisted(['Seasonal asthma secret', uuid(901)])
    expectCleanRequests()
  })

  describe('Private Vault', () => {
    let items: RecordView<VaultItemData>[]
    let files: FileMeta[]

    /** Vault list requests and file byte downloads, which must never precede verification. */
    const protectedCalls = (): Call[] => calls.filter((call) => /^\/api\/(records\/vault_item|files)/.test(call.url))

    beforeEach(() => {
      files = [{ id: uuid(1), purpose: 'vault', contentType: 'image/jpeg', sizeBytes: 64, originalName: SEEDED_FILE, createdAt: '2026-03-01T09:00:00Z' }]
      items = [{
        ...row('vault_item', uuid(101), {}, '2026-03-01'),
        data: { title: SEEDED_TITLE, category: 'insurance', tags: [SEEDED_TAG], favorite: false, archived: false, fileIds: [uuid(1)] },
      } as RecordView<VaultItemData>]
      let next = 200
      installFetch(async (method, url, call) => {
        const route = `${method} ${url.pathname}`
        if (route === 'POST /api/auth/login') {
          const { password } = JSON.parse(call.body ?? '{}') as { password?: string }
          return password === PASSWORD
            ? json({ token: REAUTH_TOKEN, user: USER })
            : json({ error: 'Incorrect email or password' }, 401)
        }
        if (route === 'GET /api/records/vault_item') return json(items)
        if (route === 'GET /api/files' && url.searchParams.get('purpose') === 'vault') return json(files)
        if (route === 'POST /api/files' && call.form !== null) {
          const picked = call.form.get('file') as File
          const meta: FileMeta = { id: uuid(next++), purpose: 'vault', contentType: picked.type, sizeBytes: picked.size, originalName: picked.name, createdAt: '2026-03-20T09:00:00Z' }
          files.push(meta)
          return json(meta, 201)
        }
        if (route === 'POST /api/records/vault_item') {
          const body = JSON.parse(call.body ?? '{}') as { date: string | null; data: VaultItemData }
          const saved = { ...row('vault_item', uuid(next++), {}, body.date), data: body.data } as RecordView<VaultItemData>
          items.push(saved)
          return json(saved)
        }
        const fileId = /^\/api\/files\/([^/]+)$/.exec(url.pathname)?.[1]
        const meta = files.find(({ id }) => id === fileId)
        if (method === 'GET' && meta !== undefined) {
          return new Response(PLAINTEXT, { status: 200, headers: { 'Content-Type': meta.contentType } })
        }
        return undefined
      })
      startAudit()
    })

    const renderVault = () => render(<AuthProvider><PrivateVault /></AuthProvider>)

    /** The locked page shows no title, category, file name, tag, count, or preview. */
    function expectLockedDisplay(): void {
      expect(screen.getByLabelText('Account password')).toBeInTheDocument()
      for (const secret of VAULT_SECRETS) expect(document.body.innerHTML).not.toContain(secret)
      expect(screen.queryByText(/Showing \d+ of/)).not.toBeInTheDocument()
      expect(screen.queryByText(/\b\d+ (?:documents?|files?)\b/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Category:/)).not.toBeInTheDocument()
      expect(screen.queryByRole('article')).not.toBeInTheDocument()
      expect(document.querySelector('img, iframe')).toBeNull()
    }

    it('reveals and requests nothing before verification, including after a wrong password', async () => {
      const user = userEvent.setup()
      const mounted = renderVault()
      expectLockedDisplay()

      await user.type(screen.getByLabelText('Account password'), WRONG_PASSWORD)
      await user.click(screen.getByRole('button', { name: 'Unlock' }))
      expect(await screen.findByRole('alert')).toBeInTheDocument()

      expectLockedDisplay()
      expect(protectedCalls()).toEqual([])
      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(['POST /api/auth/login'])
      mounted.unmount()
      expectNothingPersisted(VAULT_SECRETS)
      expectCleanRequests()
    })

    it('keeps unlock, upload, and preview in memory, revokes on lock, and remounts locked', async () => {
      const user = userEvent.setup()
      const first = renderVault()
      expectLockedDisplay()
      expect(protectedCalls()).toEqual([])

      await user.type(screen.getByLabelText('Account password'), PASSWORD)
      await user.click(screen.getByRole('button', { name: 'Unlock' }))
      await screen.findByText('Vault unlocked.')
      expect(await screen.findByRole('article', { name: SEEDED_TITLE })).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Add document' }))
      const editor = screen.getByRole('dialog', { name: 'Add vault item' })
      await user.type(within(editor).getByRole('textbox', { name: /Title/ }), NEW_TITLE)
      await user.selectOptions(within(editor).getByRole('combobox', { name: /Category/ }), 'report')
      await user.upload(within(editor).getByLabelText(/Choose files/), new File([PLAINTEXT], NEW_FILE, { type: 'image/png' }))
      await user.click(within(editor).getByRole('button', { name: 'Save vault item' }))
      const card = await screen.findByRole('article', { name: NEW_TITLE })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

      await user.click(within(card).getByRole('button', { name: `Preview ${NEW_FILE}` }))
      const preview = screen.getByRole('dialog', { name: NEW_FILE })
      expect(await within(preview).findByRole('img', { name: `Preview of ${NEW_FILE}` })).toHaveAttribute('src', 'blob:audit-1')
      expect(created).toEqual(['blob:audit-1'])
      expect(revoked).toEqual([])

      await user.click(screen.getByRole('button', { name: 'Lock' }))
      expect(await screen.findByLabelText('Account password')).toBeInTheDocument()
      expect(revoked).toEqual(['blob:audit-1'])
      expectLockedDisplay()

      const beforeRemount = calls.length
      first.unmount()
      renderVault()
      expectLockedDisplay()
      expect(calls).toHaveLength(beforeRemount)
      expect(revoked).toEqual(['blob:audit-1'])

      // The password went only to the reauth request; the vault record holds file ids, never bytes or URLs.
      const logins = calls.filter((call) => call.body?.includes(PASSWORD))
      expect(logins.map((call) => `${call.method} ${call.url}`)).toEqual(['POST /api/auth/login'])
      const recordWrite = calls.find((call) => call.method === 'POST' && call.url === '/api/records/vault_item')
      expect(JSON.parse(recordWrite?.body ?? '{}').data.fileIds).toEqual([uuid(200)])
      expectNothingPersisted(VAULT_SECRETS)
      expectCleanRequests()
    }, 20_000)
  })
})
