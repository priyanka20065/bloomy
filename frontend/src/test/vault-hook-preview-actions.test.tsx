import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_DOWNLOAD_ERROR,
  type UseVaultResult,
} from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'

const IMAGE_ID = '11111111-1111-4111-8111-111111111111'
const PDF_ID = '22222222-2222-4222-8222-222222222222'
const ITEM_ID = 'vault-preview-item'

const metadata = (id: string, originalName: string, contentType: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 4,
  originalName,
  createdAt: '2026-03-14T10:00:00Z',
})

const imageMetadata = metadata(IMAGE_ID, 'private-image.png', 'image/png')
const pdfMetadata = metadata(PDF_ID, 'private-report.pdf', 'application/pdf')

const vaultRecord = (fileIds: string[] = [IMAGE_ID, PDF_ID]): RecordView<VaultItemData> => ({
  id: ITEM_ID,
  type: 'vault_item',
  clientId: null,
  date: '2026-03-14',
  data: {
    title: 'Private documents',
    category: 'report',
    favorite: false,
    archived: false,
    fileIds,
  },
  createdAt: '2026-03-14T10:00:00Z',
  updatedAt: '2026-03-14T10:00:00Z',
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
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  return { ...mounted, gate }
}

let downloadSpy: MockInstance<typeof filesApi.download>
let createObjectUrlSpy: MockInstance<typeof URL.createObjectURL>
let revokeObjectUrlSpy: MockInstance<typeof URL.revokeObjectURL>
let hadCreateObjectUrl = false
let hadRevokeObjectUrl = false

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue([vaultRecord()])
  vi.spyOn(filesApi, 'list').mockResolvedValue([imageMetadata, pdfMetadata])
  downloadSpy = vi.spyOn(filesApi, 'download')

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
  vi.restoreAllMocks()
  if (!hadCreateObjectUrl) delete (URL as { createObjectURL?: (blob: Blob) => string }).createObjectURL
  if (!hadRevokeObjectUrl) delete (URL as { revokeObjectURL?: (url: string) => void }).revokeObjectURL
})

describe('useVault explicit preview and download actions', () => {
  it('fetches only after an explicit preview action and revokes the old preview before replacement', async () => {
    const events: string[] = []
    downloadSpy.mockImplementation(async (id) => {
      events.push(`fetch:${id}`)
      const type = id === IMAGE_ID ? 'image/png' : 'application/pdf'
      return new Blob([new Uint8Array([1, 2, 3, 4])], { type })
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
        contentType: imageMetadata.contentType,
        objectUrl: 'blob:image-preview',
      })
    })
    expect(mounted.result.current.preview?.objectUrl).toBe('blob:image-preview')

    events.length = 0
    await act(async () => {
      expect(await mounted.result.current.openPreview(PDF_ID)).toEqual({
        fileId: PDF_ID,
        fileName: pdfMetadata.originalName,
        contentType: pdfMetadata.contentType,
        objectUrl: 'blob:pdf-preview',
      })
    })

    expect(events).toEqual([
      `fetch:${PDF_ID}`,
      'revoke:blob:image-preview',
      'create:application/pdf',
    ])
    expect(mounted.result.current.preview?.objectUrl).toBe('blob:pdf-preview')

    act(() => mounted.result.current.closePreview())
    expect(mounted.result.current.preview).toBeNull()
    expect(revokeObjectUrlSpy).toHaveBeenLastCalledWith('blob:pdf-preview')
    const revokeCount = revokeObjectUrlSpy.mock.calls.length
    act(() => mounted.result.current.closePreview())
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(revokeCount)
  })

  it('downloads with the metadata filename and immediately releases its plaintext URL', async () => {
    downloadSpy.mockResolvedValue(new Blob([new Uint8Array([5, 6, 7])], { type: 'application/pdf' }))
    createObjectUrlSpy.mockReturnValue('blob:authenticated-download')
    let clicked: { href: string | null; download: string } | null = null
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked = { href: this.getAttribute('href'), download: this.download }
    })
    const mounted = await mountVault()

    let succeeded = false
    await act(async () => {
      succeeded = await mounted.result.current.download(PDF_ID)
    })

    expect(succeeded).toBe(true)
    expect(downloadSpy).toHaveBeenCalledWith(PDF_ID)
    expect(clicked).toEqual({
      href: 'blob:authenticated-download',
      download: pdfMetadata.originalName,
    })
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(document.querySelector('a[download]')).toBeNull()
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:authenticated-download')
    expect(mounted.result.current.preview).toBeNull()
    expect(mounted.result.current.actionStatus).toBe('idle')
    expect(mounted.result.current.actionError).toBeNull()
  })

  it('revokes a preview after the reduced record is saved and before its file is deleted', async () => {
    const events: string[] = []
    downloadSpy.mockResolvedValue(new Blob([new Uint8Array([1])], { type: 'image/png' }))
    createObjectUrlSpy.mockReturnValue('blob:file-being-removed')
    revokeObjectUrlSpy.mockImplementation((url) => events.push(`revoke:${url}`))
    vi.spyOn(records, 'update').mockImplementation(async () => {
      events.push('record:update')
      return vaultRecord([PDF_ID])
    })
    vi.spyOn(filesApi, 'remove').mockImplementation(async (id) => {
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
      'revoke:blob:file-being-removed',
      `file:delete:${IMAGE_ID}`,
    ])
    expect(mounted.result.current.preview).toBeNull()
  })

  it('discards in-flight plaintext at the session boundary and revokes a partial download URL on failure', async () => {
    const pendingPreview = deferred<Blob>()
    downloadSpy.mockImplementationOnce(() => pendingPreview.promise)
    const mounted = await mountVault()
    let previewOperation!: Promise<unknown>

    act(() => {
      previewOperation = mounted.result.current.openPreview(IMAGE_ID)
    })
    expect(mounted.result.current.actionStatus).toBe('previewing')

    act(() => mounted.gate.runLockCleanup())
    await act(async () => {
      pendingPreview.resolve(new Blob([new Uint8Array([1])], { type: 'image/png' }))
      expect(await previewOperation).toBeNull()
    })

    expect(createObjectUrlSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.preview).toBeNull()
    expect(mounted.result.current.actionError).toBeNull()

    // Start a fresh session to exercise a URL created before the browser download click fails.
    mounted.unmount()
    vi.mocked(records.list).mockResolvedValue([vaultRecord()])
    vi.mocked(filesApi.list).mockResolvedValue([imageMetadata, pdfMetadata])
    downloadSpy.mockResolvedValue(new Blob([new Uint8Array([2])], { type: 'application/pdf' }))
    createObjectUrlSpy.mockReturnValue('blob:partial-download')
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('browser download failed')
    })
    const next = await mountVault()

    let downloaded = true
    await act(async () => {
      downloaded = await next.result.current.download(PDF_ID)
    })

    expect(downloaded).toBe(false)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:partial-download')
    expect(next.result.current.actionError).toBe(VAULT_DOWNLOAD_ERROR)
    expect(next.result.current.preview).toBeNull()
  })
})
