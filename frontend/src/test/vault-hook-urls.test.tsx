import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ApiError, clearSession, TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_DOWNLOAD_ERROR,
  VAULT_PREVIEW_ERROR,
  type UseVaultResult,
} from '../lib/hooks/useVault'
import { useVaultGate } from '../lib/hooks/useVaultGate'
import { records, type RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'
import { setVisibility } from './media'

const IMAGE_ID = '11111111-1111-4111-8111-111111111111'
const PDF_ID = '22222222-2222-4222-8222-222222222222'
const ITEM_ID = 'vault-url-item'
const CURRENT_TOKEN = 'vault-url-current-token'
const CURRENT_USER: User = {
  id: 'vault-url-user',
  email: 'vault-url@example.com',
  name: 'Vault URL User',
  profile: null,
}

const metadata = (id: string, originalName: string, contentType: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 24,
  originalName,
  createdAt: '2026-03-15T10:00:00Z',
})

const imageMetadata = metadata(IMAGE_ID, 'private-image.png', 'image/png')
const pdfMetadata = metadata(PDF_ID, 'private-report.pdf', 'application/pdf')

const vaultRecord = (fileIds: string[] = [IMAGE_ID, PDF_ID]): RecordView<VaultItemData> => ({
  id: ITEM_ID,
  type: 'vault_item',
  clientId: null,
  date: '2026-03-15',
  data: {
    title: 'Private documents',
    category: 'report',
    favorite: false,
    archived: false,
    fileIds,
  },
  createdAt: '2026-03-15T10:00:00Z',
  updatedAt: '2026-03-15T10:00:00Z',
})

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

function createGateController() {
  const cleanups = new Set<() => void>()
  return {
    status: 'unlocked' as const,
    touch: vi.fn(),
    lock: vi.fn(),
    onLock: vi.fn((cleanup: () => void) => {
      cleanups.add(cleanup)
      return () => cleanups.delete(cleanup)
    }),
    runLockCleanup() {
      for (const cleanup of [...cleanups]) cleanup()
    },
  }
}

async function mountVault() {
  const gate = createGateController()
  const mounted = renderHook(() => useVault({ enabled: true, gate }))
  await waitFor(() => expect(mounted.result.current.items).toHaveLength(1))
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  return { ...mounted, gate }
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

async function mountIntegratedVault() {
  localStorage.setItem(TOKEN_KEY, CURRENT_TOKEN)
  localStorage.setItem(USER_KEY, JSON.stringify(CURRENT_USER))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
    jsonResponse(200, { token: 'discarded-reauth-token', user: CURRENT_USER }),
  ))

  const mounted = renderHook(() => {
    const gate = useVaultGate()
    const vault = useVault({ enabled: true, gate })
    return { gate, vault }
  }, { wrapper: authWrapper })

  await act(async () => {
    expect(await mounted.result.current.gate.unlock('correct-password', vi.fn())).toBe(true)
  })
  await waitFor(() => expect(mounted.result.current.vault.items).toHaveLength(1))
  await waitFor(() => expect(mounted.result.current.vault.loading).toBe(false))
  return mounted
}

function revokeCount(spy: MockInstance<typeof URL.revokeObjectURL>, url: string): number {
  return spy.mock.calls.filter(([revoked]) => revoked === url).length
}

function containsBlob(value: unknown, visited = new Set<object>()): boolean {
  if (value instanceof Blob) return true
  if (typeof value !== 'object' || value === null || visited.has(value)) return false
  visited.add(value)
  if (Array.isArray(value)) return value.some((entry) => containsBlob(entry, visited))
  return Object.values(value).some((entry) => containsBlob(entry, visited))
}

function storedText(storage: Storage): string {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index) ?? ''
    return `${key}\n${storage.getItem(key) ?? ''}`
  }).join('\n')
}

let recordsListSpy: MockInstance<typeof records.list>
let downloadSpy: MockInstance<typeof filesApi.download>
let createObjectUrlSpy: MockInstance<typeof URL.createObjectURL>
let revokeObjectUrlSpy: MockInstance<typeof URL.revokeObjectURL>
let hadCreateObjectUrl = false
let hadRevokeObjectUrl = false

beforeEach(() => {
  setVisibility('visible')
  recordsListSpy = vi.spyOn(records, 'list').mockResolvedValue([vaultRecord()])
  vi.spyOn(filesApi, 'list').mockResolvedValue([imageMetadata, pdfMetadata])
  downloadSpy = vi.spyOn(filesApi, 'download')
  vi.spyOn(records, 'create')
  vi.spyOn(records, 'update')
  vi.spyOn(filesApi, 'remove')

  hadCreateObjectUrl = typeof URL.createObjectURL === 'function'
  hadRevokeObjectUrl = typeof URL.revokeObjectURL === 'function'
  if (!hadCreateObjectUrl) {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: () => 'blob:placeholder',
    })
  }
  if (!hadRevokeObjectUrl) {
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: () => undefined,
    })
  }
  createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL')
  revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})

afterEach(() => {
  setVisibility('visible')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (!hadCreateObjectUrl) {
    delete (URL as { createObjectURL?: (blob: Blob) => string }).createObjectURL
  }
  if (!hadRevokeObjectUrl) {
    delete (URL as { revokeObjectURL?: (url: string) => void }).revokeObjectURL
  }
})

describe('useVault preview/download URL lifecycle', () => {
  it('fetches only on explicit actions, previews images and PDFs, and revokes replacement before create', async () => {
    const events: string[] = []
    downloadSpy.mockImplementation(async (id) => {
      events.push(`fetch:${id}`)
      const type = id === IMAGE_ID ? 'image/png' : 'application/pdf'
      return new Blob([`plaintext:${id}`], { type })
    })
    createObjectUrlSpy
      .mockImplementationOnce((blob) => {
        events.push(`create:${blob instanceof Blob ? blob.type : 'media-source'}`)
        return 'blob:image-preview'
      })
      .mockImplementationOnce((blob) => {
        events.push(`create:${blob instanceof Blob ? blob.type : 'media-source'}`)
        return 'blob:pdf-preview'
      })
    revokeObjectUrlSpy.mockImplementation((url) => events.push(`revoke:${url}`))
    const mounted = await mountVault()

    expect(downloadSpy).not.toHaveBeenCalled()
    expect(createObjectUrlSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.preview).toBeNull()

    await act(async () => {
      expect(await mounted.result.current.openPreview(IMAGE_ID)).toEqual({
        fileId: IMAGE_ID,
        fileName: imageMetadata.originalName,
        contentType: 'image/png',
        objectUrl: 'blob:image-preview',
      })
    })
    expect(events).toEqual([
      `fetch:${IMAGE_ID}`,
      'create:image/png',
    ])

    events.length = 0
    await act(async () => {
      expect(await mounted.result.current.openPreview(PDF_ID)).toEqual({
        fileId: PDF_ID,
        fileName: pdfMetadata.originalName,
        contentType: 'application/pdf',
        objectUrl: 'blob:pdf-preview',
      })
    })

    expect(events).toEqual([
      `fetch:${PDF_ID}`,
      'revoke:blob:image-preview',
      'create:application/pdf',
    ])
    expect(revokeCount(revokeObjectUrlSpy, 'blob:image-preview')).toBe(1)

    act(() => mounted.result.current.closePreview())
    expect(mounted.result.current.preview).toBeNull()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:pdf-preview')).toBe(1)

    act(() => mounted.result.current.closePreview())
    mounted.unmount()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:image-preview')).toBe(1)
    expect(revokeCount(revokeObjectUrlSpy, 'blob:pdf-preview')).toBe(1)
  })

  it('downloads with the metadata filename and revokes success and partial handoff URLs exactly once', async () => {
    downloadSpy.mockResolvedValue(new Blob(['download plaintext'], { type: 'application/pdf' }))
    createObjectUrlSpy
      .mockReturnValueOnce('blob:successful-download')
      .mockReturnValueOnce('blob:partial-download')

    let clicked: { href: string | null; download: string } | null = null
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementationOnce(function (this: HTMLAnchorElement) {
        clicked = { href: this.getAttribute('href'), download: this.download }
      })
      .mockImplementationOnce(() => {
        throw new Error('browser handoff failed')
      })
    const mounted = await mountVault()

    await act(async () => {
      expect(await mounted.result.current.download(PDF_ID)).toBe(true)
    })
    expect(downloadSpy).toHaveBeenNthCalledWith(1, PDF_ID)
    expect(clicked).toEqual({
      href: 'blob:successful-download',
      download: pdfMetadata.originalName,
    })
    expect(revokeCount(revokeObjectUrlSpy, 'blob:successful-download')).toBe(1)
    expect(document.querySelector('a[download]')).toBeNull()
    expect(mounted.result.current.preview).toBeNull()

    await act(async () => {
      expect(await mounted.result.current.download(PDF_ID)).toBe(false)
    })
    expect(downloadSpy).toHaveBeenNthCalledWith(2, PDF_ID)
    expect(clickSpy).toHaveBeenCalledTimes(2)
    expect(revokeCount(revokeObjectUrlSpy, 'blob:partial-download')).toBe(1)
    expect(mounted.result.current.actionError).toBe(VAULT_DOWNLOAD_ERROR)
    expect(mounted.result.current.preview).toBeNull()
    expect(document.querySelector('a[download]')).toBeNull()

    mounted.unmount()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:successful-download')).toBe(1)
    expect(revokeCount(revokeObjectUrlSpy, 'blob:partial-download')).toBe(1)
  })

  it('revokes an active preview after the reduced record save and before file removal', async () => {
    const events: string[] = []
    downloadSpy.mockResolvedValue(new Blob(['image plaintext'], { type: 'image/png' }))
    createObjectUrlSpy.mockReturnValue('blob:removed-file-preview')
    revokeObjectUrlSpy.mockImplementation((url) => events.push(`revoke:${url}`))
    vi.mocked(records.update).mockImplementation(async (_type, _id, input) => {
      events.push('record:update')
      return vaultRecord((input.data as VaultItemData).fileIds)
    })
    vi.mocked(filesApi.remove).mockImplementation(async (id) => {
      events.push(`file:delete:${id}`)
    })
    const mounted = await mountVault()
    await act(async () => {
      await mounted.result.current.openPreview(IMAGE_ID)
    })
    events.length = 0

    let result: Awaited<ReturnType<UseVaultResult['removeFile']>> = null
    await act(async () => {
      result = await mounted.result.current.removeFile(mounted.result.current.items[0]!, IMAGE_ID)
    })

    expect(result).toEqual({
      status: 'removed',
      item: expect.objectContaining({ fileIds: [PDF_ID] }),
    })
    expect(events).toEqual([
      'record:update',
      'revoke:blob:removed-file-preview',
      `file:delete:${IMAGE_ID}`,
    ])
    expect(mounted.result.current.preview).toBeNull()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:removed-file-preview')).toBe(1)

    const updatePayload = vi.mocked(records.update).mock.calls[0]?.[2]
    expect(containsBlob(updatePayload)).toBe(false)
    expect(JSON.stringify(updatePayload)).not.toMatch(/plaintext|blob:|fileName|objectUrl|preview|private-image\.png/)

    mounted.unmount()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:removed-file-preview')).toBe(1)
  })

  it('clears preview state and revokes every registered URL once on Vault lock', async () => {
    downloadSpy.mockResolvedValue(new Blob(['locked plaintext'], { type: 'image/png' }))
    createObjectUrlSpy.mockReturnValue('blob:lock-preview')
    const mounted = await mountVault()
    await act(async () => {
      await mounted.result.current.openPreview(IMAGE_ID)
    })
    act(() => {
      mounted.result.current.trackObjectUrl('blob:lock-auxiliary')
      mounted.result.current.trackObjectUrl('blob:lock-auxiliary')
      mounted.gate.runLockCleanup()
    })

    expect(mounted.result.current.preview).toBeNull()
    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.actionError).toBeNull()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:lock-preview')).toBe(1)
    expect(revokeCount(revokeObjectUrlSpy, 'blob:lock-auxiliary')).toBe(1)

    act(() => mounted.gate.runLockCleanup())
    mounted.unmount()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:lock-preview')).toBe(1)
    expect(revokeCount(revokeObjectUrlSpy, 'blob:lock-auxiliary')).toBe(1)
  })

  it('revokes an active preview exactly once when the hook unmounts', async () => {
    downloadSpy.mockResolvedValue(new Blob(['unmount plaintext'], { type: 'application/pdf' }))
    createObjectUrlSpy.mockReturnValue('blob:unmount-preview')
    const mounted = await mountVault()
    await act(async () => {
      await mounted.result.current.openPreview(PDF_ID)
    })

    mounted.unmount()

    expect(revokeCount(revokeObjectUrlSpy, 'blob:unmount-preview')).toBe(1)
  })

  it('locks through the real gate and revokes the preview when the document becomes hidden', async () => {
    downloadSpy.mockResolvedValue(new Blob(['hidden plaintext'], { type: 'image/png' }))
    createObjectUrlSpy.mockReturnValue('blob:hidden-preview')
    const mounted = await mountIntegratedVault()
    await act(async () => {
      await mounted.result.current.vault.openPreview(IMAGE_ID)
    })

    act(() => setVisibility('hidden'))

    expect(mounted.result.current.gate).toMatchObject({
      status: 'locked',
      lockReason: 'hidden',
    })
    expect(mounted.result.current.vault.preview).toBeNull()
    expect(mounted.result.current.vault.items).toEqual([])
    expect(mounted.result.current.vault.files.size).toBe(0)
    expect(revokeCount(revokeObjectUrlSpy, 'blob:hidden-preview')).toBe(1)

    act(() => setVisibility('hidden'))
    mounted.unmount()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:hidden-preview')).toBe(1)
    setVisibility('visible')
  })

  it('locks through the real gate before an expired-auth request rejects and revokes once', async () => {
    const events: string[] = []
    downloadSpy.mockResolvedValue(new Blob(['expired plaintext'], { type: 'application/pdf' }))
    createObjectUrlSpy.mockReturnValue('blob:expired-preview')
    revokeObjectUrlSpy.mockImplementation((url) => events.push(`revoke:${url}`))
    const mounted = await mountIntegratedVault()
    await act(async () => {
      await mounted.result.current.vault.openPreview(PDF_ID)
    })

    recordsListSpy.mockImplementationOnce(async () => {
      events.push('request:401')
      clearSession('expired')
      events.push('request:reject')
      throw new ApiError(401, 'Session expired')
    })

    await act(async () => {
      await mounted.result.current.vault.reloadItems()
      events.push('reload:resolved')
    })

    expect(mounted.result.current.gate).toMatchObject({
      status: 'locked',
      lockReason: 'expired',
    })
    expect(mounted.result.current.vault.preview).toBeNull()
    expect(mounted.result.current.vault.items).toEqual([])
    expect(mounted.result.current.vault.actionError).toBeNull()
    expect(events.indexOf('request:401')).toBeLessThan(events.indexOf('revoke:blob:expired-preview'))
    expect(events.indexOf('revoke:blob:expired-preview')).toBeLessThan(events.indexOf('request:reject'))
    expect(events.indexOf('request:reject')).toBeLessThan(events.indexOf('reload:resolved'))
    expect(revokeCount(revokeObjectUrlSpy, 'blob:expired-preview')).toBe(1)

    act(() => clearSession('expired'))
    mounted.unmount()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:expired-preview')).toBe(1)
  })

  it('keeps the current preview on a failed replacement and discards a late plaintext fetch after lock', async () => {
    const pending = deferred<Blob>()
    downloadSpy
      .mockResolvedValueOnce(new Blob(['initial plaintext'], { type: 'image/png' }))
      .mockRejectedValueOnce(new Error('preview fetch failed'))
      .mockImplementationOnce(() => pending.promise)
    createObjectUrlSpy.mockReturnValue('blob:surviving-preview')
    const mounted = await mountVault()

    await act(async () => {
      await mounted.result.current.openPreview(IMAGE_ID)
    })
    await act(async () => {
      expect(await mounted.result.current.openPreview(PDF_ID)).toBeNull()
    })

    expect(mounted.result.current.preview?.objectUrl).toBe('blob:surviving-preview')
    expect(mounted.result.current.actionError).toBe(VAULT_PREVIEW_ERROR)
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled()

    act(() => mounted.result.current.closePreview())
    expect(revokeCount(revokeObjectUrlSpy, 'blob:surviving-preview')).toBe(1)

    let pendingPreview!: Promise<unknown>
    act(() => {
      pendingPreview = mounted.result.current.openPreview(PDF_ID)
    })
    expect(mounted.result.current.actionStatus).toBe('previewing')
    act(() => mounted.gate.runLockCleanup())

    await act(async () => {
      pending.resolve(new Blob(['late plaintext'], { type: 'application/pdf' }))
      expect(await pendingPreview).toBeNull()
    })

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(mounted.result.current.preview).toBeNull()
    expect(mounted.result.current.actionError).toBeNull()
    expect(revokeCount(revokeObjectUrlSpy, 'blob:surviving-preview')).toBe(1)
  })

  it('never persists plaintext, Blobs, filenames, object URLs, or preview state or puts them in URL parameters', async () => {
    localStorage.clear()
    sessionStorage.clear()
    const originalHref = window.location.href
    const localBefore = storedText(localStorage)
    const sessionBefore = storedText(sessionStorage)
    const storageSet = vi.spyOn(Storage.prototype, 'setItem')
    const storageRemove = vi.spyOn(Storage.prototype, 'removeItem')
    const storageClear = vi.spyOn(Storage.prototype, 'clear')
    const indexedDb = {
      open: vi.fn(),
      deleteDatabase: vi.fn(),
      databases: vi.fn(),
    }
    vi.stubGlobal('indexedDB', indexedDb)
    const historySpies = [
      vi.spyOn(window.history, 'pushState'),
      vi.spyOn(window.history, 'replaceState'),
      vi.spyOn(window.history, 'go'),
      vi.spyOn(window.history, 'back'),
      vi.spyOn(window.history, 'forward'),
    ]

    const plaintext = 'TOP-SECRET-PLAINTEXT'
    const previewUrl = 'blob:private-preview-object-url'
    const downloadUrl = 'blob:private-download-object-url'
    downloadSpy.mockResolvedValue(new Blob([plaintext], { type: 'application/pdf' }))
    createObjectUrlSpy
      .mockReturnValueOnce(previewUrl)
      .mockReturnValueOnce(downloadUrl)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const mounted = await mountVault()

    await act(async () => {
      await mounted.result.current.openPreview(PDF_ID)
      await mounted.result.current.download(PDF_ID)
    })
    expect(mounted.result.current.preview).toEqual(expect.objectContaining({
      fileName: pdfMetadata.originalName,
      objectUrl: previewUrl,
    }))
    act(() => mounted.result.current.closePreview())
    mounted.unmount()

    expect(storageSet).not.toHaveBeenCalled()
    expect(storageRemove).not.toHaveBeenCalled()
    expect(storageClear).not.toHaveBeenCalled()
    expect(storedText(localStorage)).toBe(localBefore)
    expect(storedText(sessionStorage)).toBe(sessionBefore)
    expect(indexedDb.open).not.toHaveBeenCalled()
    expect(indexedDb.deleteDatabase).not.toHaveBeenCalled()
    expect(indexedDb.databases).not.toHaveBeenCalled()
    for (const historySpy of historySpies) expect(historySpy).not.toHaveBeenCalled()
    expect(window.location.href).toBe(originalHref)
    expect(window.location.search).not.toContain('preview')
    expect(window.location.search).not.toContain('filename')
    expect(window.location.search).not.toContain('objectUrl')
    expect(window.location.search).not.toContain(previewUrl)
    expect(window.location.search).not.toContain(downloadUrl)
    expect(records.create).not.toHaveBeenCalled()
    expect(records.update).not.toHaveBeenCalled()

    const persisted = `${storedText(localStorage)}\n${storedText(sessionStorage)}\n${window.location.search}`
    for (const secret of [
      plaintext,
      previewUrl,
      downloadUrl,
      pdfMetadata.originalName,
      'objectUrl',
      'fileName',
      'preview',
    ]) {
      expect(persisted).not.toContain(secret)
    }
    expect(containsBlob(storageSet.mock.calls)).toBe(false)
    expect(revokeCount(revokeObjectUrlSpy, previewUrl)).toBe(1)
    expect(revokeCount(revokeObjectUrlSpy, downloadUrl)).toBe(1)
  })
})
