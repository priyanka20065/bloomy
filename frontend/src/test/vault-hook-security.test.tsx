import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ApiError, clearSession, TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_ITEMS_LOAD_ERROR,
  VAULT_METADATA_LOAD_ERROR,
  type UseVaultResult,
} from '../lib/hooks/useVault'
import {
  useVaultGate,
  type VaultGate,
  type VaultGateStatus,
} from '../lib/hooks/useVaultGate'
import { records, type RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'

const fileId = '11111111-1111-4111-8111-111111111111'
const currentToken = 'vault-hook-main-token'
const currentUser: User = {
  id: 'vault-hook-user',
  email: 'vault-hook@example.com',
  name: 'Vault Hook User',
  profile: null,
}

const vaultRecord = (id = 'vault-record-1'): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date: '2026-03-12',
  data: {
    title: 'Private report',
    category: 'report',
    tags: ['private-tag'],
    favorite: false,
    archived: false,
    fileIds: [fileId],
  },
  createdAt: '2026-03-12T12:00:00Z',
  updatedAt: '2026-03-12T12:00:00Z',
})

const vaultMetadata = (id = fileId): FileMeta => ({
  id,
  purpose: 'vault',
  contentType: 'application/pdf',
  sizeBytes: 128,
  originalName: 'private-report.pdf',
  createdAt: '2026-03-12T12:00:00Z',
})

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept
    reject = decline
  })
  return { promise, resolve, reject }
}

function createGateController() {
  const cleanups = new Set<() => void>()
  const touch = vi.fn()
  const lock = vi.fn()
  const onLock = vi.fn((cleanup: () => void) => {
    cleanups.add(cleanup)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      cleanups.delete(cleanup)
    }
  })

  return {
    onLock,
    touch,
    lock,
    runLockCleanup() {
      for (const cleanup of [...cleanups]) cleanup()
    },
    listenerCount: () => cleanups.size,
  }
}

function mountVault(
  controller: ReturnType<typeof createGateController>,
  initial: { enabled: boolean; status: VaultGateStatus },
) {
  return renderHook(
    ({ enabled, status }: { enabled: boolean; status: VaultGateStatus }) => {
      // Keep the activity/expiry methods available for the task 14.2 create API without exercising
      // upload behavior in this security-boundary suite.
      const gate = {
        status,
        onLock: controller.onLock,
        touch: controller.touch,
        lock: controller.lock,
      }
      return useVault({ enabled, gate })
    },
    { initialProps: initial },
  )
}

function VaultDisclosureHarness({
  controller,
  status,
  capture,
}: {
  controller: ReturnType<typeof createGateController>
  status: VaultGateStatus
  capture(vault: UseVaultResult): void
}) {
  const gate = {
    status,
    onLock: controller.onLock,
    touch: controller.touch,
    lock: controller.lock,
  }
  const vault = useVault({ enabled: true, gate })
  capture(vault)
  const metadata = [...vault.files.values()]

  return (
    <section aria-label="Vault hook security harness">
      {vault.items.length > 0 && <p>Document count: {vault.items.length}</p>}
      {vault.items.map((item) => (
        <article key={item.id}>
          <h2>{item.title}</h2>
          {item.tags?.map((tag) => <span key={tag}>Tag: {tag}</span>)}
        </article>
      ))}
      {metadata.map((file) => (
        <p key={file.id}>Metadata: {file.originalName} ({file.contentType})</p>
      ))}
      {vault.error && <p role="alert">{vault.error}</p>}
    </section>
  )
}

function IntegratedVaultData({
  gate,
  capture,
  events,
}: {
  gate: VaultGate
  capture(vault: UseVaultResult): void
  events: string[]
}) {
  const vault = useVault({ enabled: true, gate })
  capture(vault)
  events.push(`vault-render:${gate.status}:${vault.items.length}:${vault.error ?? 'no-error'}`)

  return (
    <section aria-label="Integrated unlocked vault">
      {vault.items.map((item) => <p key={item.id}>{item.title}</p>)}
      {vault.error && <p role="alert">{vault.error}</p>}
    </section>
  )
}

function ExpiredAuthHarness({
  captureGate,
  captureVault,
  events,
}: {
  captureGate(gate: VaultGate): void
  captureVault(vault: UseVaultResult): void
  events: string[]
}) {
  const gate = useVaultGate()
  captureGate(gate)
  events.push(`gate-render:${gate.status}`)

  return (
    <section>
      <output aria-label="Integrated vault gate status">{gate.status}</output>
      {gate.status === 'unlocked' && (
        <IntegratedVaultData gate={gate} capture={captureVault} events={events} />
      )}
    </section>
  )
}

function authWrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>
}

const jsonResponse = (status: number, body: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

let recordsListSpy: MockInstance<typeof records.list>
let filesListSpy: MockInstance<typeof filesApi.list>
let revokeObjectUrlSpy: MockInstance<(url: string) => void>
let hadRevokeObjectUrl = false

beforeEach(() => {
  recordsListSpy = vi.spyOn(records, 'list')
  filesListSpy = vi.spyOn(filesApi, 'list')

  hadRevokeObjectUrl = typeof URL.revokeObjectURL === 'function'
  if (!hadRevokeObjectUrl) {
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: () => undefined,
    })
  }
  revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (!hadRevokeObjectUrl) delete (URL as { revokeObjectURL?: (url: string) => void }).revokeObjectURL
})

describe('useVault deferred loading and sensitive cleanup', () => {
  it('makes no protected request when either the enabled guard or unlocked gate check fails', () => {
    recordsListSpy.mockResolvedValue([])
    filesListSpy.mockResolvedValue([])
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: false, status: 'unlocked' })

    expect(recordsListSpy).not.toHaveBeenCalled()
    expect(filesListSpy).not.toHaveBeenCalled()
    expect(mounted.result.current).toMatchObject({
      items: [],
      loading: false,
      error: null,
      itemsLoading: false,
      metadataLoading: false,
    })

    mounted.rerender({ enabled: true, status: 'locked' })

    expect(recordsListSpy).not.toHaveBeenCalled()
    expect(filesListSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.files.size).toBe(0)
  })

  it('forwards raw keyboard, pointer, and touch activity through its public touch action', () => {
    recordsListSpy.mockResolvedValue([])
    filesListSpy.mockResolvedValue([])
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    expect(gate.touch).not.toHaveBeenCalled()
    act(() => {
      mounted.result.current.touch()
      mounted.result.current.touch()
      mounted.result.current.touch()
    })

    expect(gate.touch).toHaveBeenCalledTimes(3)
  })

  it('clears a loaded session on disable and starts re-enabled loading from empty state', async () => {
    const nextItems = deferred<unknown>()
    const nextMetadata = deferred<unknown>()
    recordsListSpy
      .mockResolvedValueOnce([vaultRecord()])
      .mockImplementationOnce(() => nextItems.promise as ReturnType<typeof records.list>)
    filesListSpy
      .mockResolvedValueOnce([vaultMetadata()])
      .mockImplementationOnce(() => nextMetadata.promise as ReturnType<typeof filesApi.list>)
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    await waitFor(() => expect(mounted.result.current.loading).toBe(false))
    expect(mounted.result.current.items).toHaveLength(1)
    expect(mounted.result.current.files.size).toBe(1)
    act(() => mounted.result.current.trackObjectUrl('blob:disable-transition'))

    mounted.rerender({ enabled: false, status: 'unlocked' })

    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.loading).toBe(false)
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:disable-transition')
    expect(recordsListSpy).toHaveBeenCalledTimes(1)
    expect(filesListSpy).toHaveBeenCalledTimes(1)

    mounted.rerender({ enabled: true, status: 'unlocked' })

    expect(recordsListSpy).toHaveBeenCalledTimes(2)
    expect(filesListSpy).toHaveBeenCalledTimes(2)
    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.loading).toBe(true)

    await act(async () => {
      nextItems.resolve([vaultRecord('vault-record-2')])
      nextMetadata.resolve([vaultMetadata('22222222-2222-4222-8222-222222222222')])
      await Promise.all([nextItems.promise, nextMetadata.promise])
    })

    expect(mounted.result.current.items.map((item) => item.id)).toEqual(['vault-record-2'])
    expect(mounted.result.current.files.has('22222222-2222-4222-8222-222222222222')).toBe(true)
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1)
  })

  it('starts item and metadata requests in parallel and flattens both lists defensively', async () => {
    const itemRequest = deferred<unknown>()
    const metadataRequest = deferred<unknown>()
    recordsListSpy.mockImplementation(() => itemRequest.promise as ReturnType<typeof records.list>)
    filesListSpy.mockImplementation(() => metadataRequest.promise as ReturnType<typeof filesApi.list>)
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    expect(recordsListSpy).toHaveBeenCalledTimes(1)
    expect(recordsListSpy).toHaveBeenCalledWith('vault_item')
    expect(filesListSpy).toHaveBeenCalledTimes(1)
    expect(filesListSpy).toHaveBeenCalledWith('vault')
    expect(mounted.result.current).toMatchObject({
      loading: true,
      itemsLoading: true,
      metadataLoading: true,
    })

    metadataRequest.resolve([
      vaultMetadata(),
      { ...vaultMetadata('ignored-purpose'), purpose: 'note' },
      { id: 'malformed' },
    ])
    await waitFor(() => expect(mounted.result.current.metadataLoading).toBe(false))
    expect(mounted.result.current.itemsLoading).toBe(true)
    expect(mounted.result.current.files.get(fileId)).toEqual(vaultMetadata())
    expect(mounted.result.current.metadata).toBe(mounted.result.current.files)
    expect(mounted.result.current.files.size).toBe(1)

    itemRequest.resolve([
      vaultRecord(),
      { ...vaultRecord('wrong-type'), type: 'health_note' },
      { ...vaultRecord('malformed-data'), data: null },
    ])
    await waitFor(() => expect(mounted.result.current.loading).toBe(false))

    expect(mounted.result.current.items).toEqual([
      expect.objectContaining({
        id: 'vault-record-1',
        title: 'Private report',
        date: '2026-03-12',
        fileIds: [fileId],
      }),
    ])
    expect(mounted.result.current.error).toBeNull()
  })

  it('rejects malformed top-level lists with generic errors and no response detail leakage', async () => {
    recordsListSpy.mockResolvedValue({ title: 'Malformed private title' } as never)
    filesListSpy.mockResolvedValue({ originalName: 'malformed-private.pdf' } as never)
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    await waitFor(() => expect(mounted.result.current.loading).toBe(false))

    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.itemsError).toBe(VAULT_ITEMS_LOAD_ERROR)
    expect(mounted.result.current.metadataError).toBe(VAULT_METADATA_LOAD_ERROR)
    expect(mounted.result.current.error).toBe(VAULT_ITEMS_LOAD_ERROR)
    expect(JSON.stringify(mounted.result.current)).not.toContain('Malformed private title')
    expect(JSON.stringify(mounted.result.current)).not.toContain('malformed-private.pdf')
  })

  it('suppresses older overlapping item and metadata responses within one session', async () => {
    const olderItems = deferred<unknown>()
    const newerItems = deferred<unknown>()
    const olderMetadata = deferred<unknown>()
    const newerMetadata = deferred<unknown>()
    recordsListSpy
      .mockImplementationOnce(() => olderItems.promise as ReturnType<typeof records.list>)
      .mockImplementationOnce(() => newerItems.promise as ReturnType<typeof records.list>)
    filesListSpy
      .mockImplementationOnce(() => olderMetadata.promise as ReturnType<typeof filesApi.list>)
      .mockImplementationOnce(() => newerMetadata.promise as ReturnType<typeof filesApi.list>)
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })
    let currentItems!: Promise<void>
    let currentMetadata!: Promise<void>

    act(() => {
      currentItems = mounted.result.current.reloadItems()
      currentMetadata = mounted.result.current.reloadMetadata()
    })

    await act(async () => {
      newerItems.resolve([vaultRecord('current-item')])
      newerMetadata.resolve([vaultMetadata('22222222-2222-4222-8222-222222222222')])
      await Promise.all([currentItems, currentMetadata])
    })

    expect(mounted.result.current.items.map((item) => item.id)).toEqual(['current-item'])
    expect([...mounted.result.current.files.keys()]).toEqual([
      '22222222-2222-4222-8222-222222222222',
    ])

    await act(async () => {
      olderItems.resolve([vaultRecord('stale-item')])
      olderMetadata.resolve([vaultMetadata()])
      await Promise.all([olderItems.promise, olderMetadata.promise])
    })

    expect(mounted.result.current.items.map((item) => item.id)).toEqual(['current-item'])
    expect([...mounted.result.current.files.keys()]).toEqual([
      '22222222-2222-4222-8222-222222222222',
    ])
    expect(mounted.result.current.loading).toBe(false)
    expect(mounted.result.current.error).toBeNull()
  })

  it('keeps independent partial-failure state and retries either list safely', async () => {
    recordsListSpy
      .mockRejectedValueOnce(new Error('Private report must not escape through an error'))
      .mockResolvedValueOnce([vaultRecord()])
    filesListSpy.mockResolvedValueOnce([vaultMetadata()])
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    await waitFor(() => expect(mounted.result.current.loading).toBe(false))
    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.itemsError).toBe(VAULT_ITEMS_LOAD_ERROR)
    expect(mounted.result.current.metadataError).toBeNull()
    expect(mounted.result.current.files.get(fileId)).toEqual(vaultMetadata())
    expect(mounted.result.current.error).toBe(VAULT_ITEMS_LOAD_ERROR)
    expect(mounted.result.current.error).not.toContain('Private report')

    await act(async () => {
      await mounted.result.current.reloadItems()
    })
    expect(mounted.result.current.items).toHaveLength(1)
    expect(mounted.result.current.itemsError).toBeNull()
    expect(filesListSpy).toHaveBeenCalledTimes(1)

    filesListSpy
      .mockRejectedValueOnce(new Error('private-report.pdf must not escape through an error'))
      .mockResolvedValueOnce([vaultMetadata('replacement-file')])
    await act(async () => {
      await mounted.result.current.reloadMetadata()
    })
    expect(mounted.result.current.metadataError).toBe(VAULT_METADATA_LOAD_ERROR)
    expect(mounted.result.current.items.map((item) => item.id)).toEqual(['vault-record-1'])
    expect(mounted.result.current.files.has(fileId)).toBe(true)
    expect(mounted.result.current.error).not.toContain('private-report.pdf')

    await act(async () => {
      await mounted.result.current.reloadMetadata()
    })
    expect(mounted.result.current.metadataError).toBeNull()
    expect(mounted.result.current.files.has('replacement-file')).toBe(true)
    expect(recordsListSpy).toHaveBeenCalledTimes(2)
  })

  it('clears on lock and suppresses responses from the ended Vault session', async () => {
    const itemRequest = deferred<unknown>()
    const metadataRequest = deferred<unknown>()
    recordsListSpy.mockImplementation(() => itemRequest.promise as ReturnType<typeof records.list>)
    filesListSpy.mockImplementation(() => metadataRequest.promise as ReturnType<typeof filesApi.list>)
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    act(() => {
      gate.runLockCleanup()
      mounted.rerender({ enabled: true, status: 'locked' })
    })

    expect(mounted.result.current).toMatchObject({
      items: [],
      loading: false,
      error: null,
      itemsError: null,
      metadataError: null,
    })
    expect(mounted.result.current.files.size).toBe(0)

    await act(async () => {
      itemRequest.resolve([vaultRecord()])
      metadataRequest.reject(new Error('late private filename'))
      await Promise.allSettled([itemRequest.promise, metadataRequest.promise])
    })

    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.error).toBeNull()
    expect(recordsListSpy).toHaveBeenCalledTimes(1)
    expect(filesListSpy).toHaveBeenCalledTimes(1)
  })

  it('removes title, filename, count, tag, and metadata from a rendered harness after lock', async () => {
    recordsListSpy.mockResolvedValue([vaultRecord()])
    filesListSpy.mockResolvedValue([vaultMetadata()])
    const gate = createGateController()
    let currentVault!: UseVaultResult
    const mounted = render(
      <VaultDisclosureHarness
        controller={gate}
        status="unlocked"
        capture={(vault) => { currentVault = vault }}
      />,
    )

    expect(await screen.findByText('Private report')).toBeInTheDocument()
    expect(screen.getByText('Document count: 1')).toBeInTheDocument()
    expect(screen.getByText('Tag: private-tag')).toBeInTheDocument()
    expect(screen.getByText(/private-report\.pdf/)).toBeInTheDocument()
    expect(screen.getByText(/Metadata:/)).toBeInTheDocument()
    expect(screen.getByText(/application\/pdf/)).toBeInTheDocument()

    act(() => {
      gate.runLockCleanup()
      mounted.rerender(
        <VaultDisclosureHarness
          controller={gate}
          status="locked"
          capture={(vault) => { currentVault = vault }}
        />,
      )
    })

    expect(screen.queryByText('Private report')).not.toBeInTheDocument()
    expect(screen.queryByText(/Document count:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/private-tag/)).not.toBeInTheDocument()
    expect(screen.queryByText(/private-report\.pdf/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Metadata:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/application\/pdf/)).not.toBeInTheDocument()
    expect(currentVault.items).toEqual([])
    expect(currentVault.files.size).toBe(0)
    expect(currentVault.error).toBeNull()
  })

  it('revokes tracked URLs during synchronous lock cleanup before any locked render', async () => {
    recordsListSpy.mockResolvedValue([vaultRecord()])
    filesListSpy.mockResolvedValue([vaultMetadata()])
    const gate = createGateController()
    const events: string[] = []
    revokeObjectUrlSpy.mockImplementation((url) => events.push(`revoke:${url}`))

    const mounted = renderHook(
      ({ status }: { status: VaultGateStatus }) => {
        const integration = {
          status,
          onLock: gate.onLock,
          touch: gate.touch,
          lock: gate.lock,
        }
        const vault = useVault({ enabled: true, gate: integration })
        events.push(`render:${status}:${vault.items.length}`)
        return vault
      },
      { initialProps: { status: 'unlocked' as VaultGateStatus } },
    )
    await waitFor(() => expect(mounted.result.current.loading).toBe(false))
    expect(mounted.result.current.items).toHaveLength(1)

    act(() => {
      mounted.result.current.trackObjectUrl('blob:vault-preview')
      mounted.result.current.trackObjectUrl('blob:vault-preview')
      mounted.result.current.trackObjectUrl('blob:vault-download')
    })
    events.length = 0

    act(() => {
      gate.runLockCleanup()
      events.push('gate:cleanup-returned')
      mounted.rerender({ status: 'locked' })
    })

    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(2)
    expect(revokeObjectUrlSpy.mock.calls.map(([url]) => url).sort()).toEqual([
      'blob:vault-download',
      'blob:vault-preview',
    ])
    expect(events.indexOf('revoke:blob:vault-preview')).toBeLessThan(events.indexOf('gate:cleanup-returned'))
    expect(events.indexOf('revoke:blob:vault-download')).toBeLessThan(events.indexOf('gate:cleanup-returned'))
    expect(events.indexOf('gate:cleanup-returned')).toBeLessThan(events.indexOf('render:locked:0'))
    expect(events).not.toContain('render:locked:1')
    expect(mounted.result.current).toMatchObject({
      items: [],
      loading: false,
      error: null,
      preview: null,
      uploadProgress: null,
      protectedPendingDisplay: null,
      actionError: null,
    })
    expect(mounted.result.current.files.size).toBe(0)

    act(() => gate.runLockCleanup())
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(2)
  })

  it('locks and cleans synchronously before an expired-auth list error can publish', async () => {
    localStorage.setItem(TOKEN_KEY, currentToken)
    localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
    const events: string[] = []
    revokeObjectUrlSpy.mockImplementation((url) => events.push(`revoke:${url}`))
    recordsListSpy
      .mockResolvedValueOnce([vaultRecord()])
      .mockImplementationOnce(async () => {
        events.push('records:401')
        clearSession('expired')
        events.push('records:rejected')
        throw new ApiError(401, 'Session expired')
      })
    filesListSpy.mockResolvedValue([vaultMetadata()])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse(200, { token: 'discarded-reauth-token', user: currentUser }),
    ))
    let gate!: VaultGate
    let vault!: UseVaultResult

    render(
      <ExpiredAuthHarness
        captureGate={(nextGate) => { gate = nextGate }}
        captureVault={(nextVault) => { vault = nextVault }}
        events={events}
      />,
      { wrapper: authWrapper },
    )

    await act(async () => {
      expect(await gate.unlock('correct-password', vi.fn())).toBe(true)
    })
    expect(await screen.findByText('Private report')).toBeInTheDocument()
    act(() => vault.trackObjectUrl('blob:expired-auth-preview'))

    await act(async () => {
      await vault.reloadItems()
      events.push('reload:resolved')
    })

    expect(gate).toMatchObject({ status: 'locked', lockReason: 'expired', error: null })
    expect(screen.getByLabelText('Integrated vault gate status')).toHaveTextContent('locked')
    expect(screen.queryByRole('region', { name: 'Integrated unlocked vault' })).not.toBeInTheDocument()
    expect(screen.queryByText('Private report')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(events.indexOf('records:401')).toBeLessThan(events.indexOf('revoke:blob:expired-auth-preview'))
    expect(events.indexOf('revoke:blob:expired-auth-preview')).toBeLessThan(events.indexOf('records:rejected'))
    expect(events.indexOf('records:rejected')).toBeLessThan(events.indexOf('reload:resolved'))
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1)
  })

  it('writes no protected hook state to storage, IndexedDB, history, or logs', async () => {
    recordsListSpy.mockResolvedValue([vaultRecord()])
    filesListSpy.mockResolvedValue([vaultMetadata()])
    const storageSpies = [
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(Storage.prototype, 'removeItem'),
      vi.spyOn(Storage.prototype, 'clear'),
    ]
    const indexedDbSpies = {
      open: vi.fn(),
      deleteDatabase: vi.fn(),
      databases: vi.fn(),
    }
    vi.stubGlobal('indexedDB', indexedDbSpies)
    const historySpies = [
      vi.spyOn(window.history, 'pushState'),
      vi.spyOn(window.history, 'replaceState'),
      vi.spyOn(window.history, 'go'),
      vi.spyOn(window.history, 'back'),
      vi.spyOn(window.history, 'forward'),
    ]
    const consoleSpies = [
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'trace').mockImplementation(() => undefined),
    ]
    const originalHref = window.location.href
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })

    await waitFor(() => expect(mounted.result.current.loading).toBe(false))
    act(() => {
      mounted.result.current.trackObjectUrl('blob:memory-only-preview')
      gate.runLockCleanup()
    })
    mounted.rerender({ enabled: true, status: 'locked' })
    mounted.unmount()

    for (const spy of storageSpies) expect(spy).not.toHaveBeenCalled()
    expect(indexedDbSpies.open).not.toHaveBeenCalled()
    expect(indexedDbSpies.deleteDatabase).not.toHaveBeenCalled()
    expect(indexedDbSpies.databases).not.toHaveBeenCalled()
    for (const spy of historySpies) expect(spy).not.toHaveBeenCalled()
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
    expect(window.location.href).toBe(originalHref)
    expect(localStorage).toHaveLength(0)
    expect(sessionStorage).toHaveLength(0)
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1)
  })

  it('performs the same URL cleanup on unmount and ignores an outstanding retry', async () => {
    recordsListSpy.mockResolvedValueOnce([vaultRecord()])
    filesListSpy.mockResolvedValue([vaultMetadata()])
    const gate = createGateController()
    const mounted = mountVault(gate, { enabled: true, status: 'unlocked' })
    await waitFor(() => expect(mounted.result.current.loading).toBe(false))

    act(() => {
      mounted.result.current.trackObjectUrl('blob:already-revoked')
      mounted.result.current.trackObjectUrl('blob:unmount-preview')
      mounted.result.current.revokeObjectUrl('blob:already-revoked')
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:already-revoked')

    const outstanding = deferred<unknown>()
    recordsListSpy.mockImplementationOnce(() => outstanding.promise as ReturnType<typeof records.list>)
    let retry!: Promise<void>
    act(() => {
      retry = mounted.result.current.reloadItems()
    })
    expect(mounted.result.current.itemsLoading).toBe(true)

    mounted.unmount()
    expect(gate.listenerCount()).toBe(0)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:unmount-preview')
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(2)

    await act(async () => {
      outstanding.resolve([vaultRecord('late-after-unmount')])
      await retry
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(2)
  })
})
