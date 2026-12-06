// Phase 8 task 14.6: Vault_Activity touches, success-only reactions, and 401 lock-before-error.
// Requirements 10.17, 16.11, 17.3, 17.4, 17.5, 17.6
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ApiError } from '../lib/api'
import { defaultBus } from '../lib/bunny/reactionBus'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_CREATE_REACTION_LINE,
  type UseVaultResult,
} from '../lib/hooks/useVault'
import type { VaultLockReason } from '../lib/hooks/useVaultGate'
import { records, type RecordView } from '../lib/records'
import type { VaultDraft, VaultItemData } from '../lib/vault'

const IMAGE_ID = '11111111-1111-4111-8111-111111111111'
const PDF_ID = '22222222-2222-4222-8222-222222222222'
const NEW_FILE_ID = '33333333-3333-4333-8333-333333333333'
const ITEM_ID = 'vault-activity-item'
const CREATED_ID = 'vault-activity-created'

/** User-entered values that must never appear in a Bunny line. */
const PROTECTED = {
  title: 'Private activity report',
  provider: 'Private activity clinic',
  tag: 'private-activity-tag',
  imageName: 'private-activity-scan.png',
  pdfName: 'private-activity-report.pdf',
  uploadName: 'private-activity-upload.pdf',
}

const metadata = (id: string, originalName: string, contentType: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 4,
  originalName,
  createdAt: '2026-03-14T10:00:00Z',
})

const imageMetadata = metadata(IMAGE_ID, PROTECTED.imageName, 'image/png')
const pdfMetadata = metadata(PDF_ID, PROTECTED.pdfName, 'application/pdf')
const uploadedMetadata = metadata(NEW_FILE_ID, PROTECTED.uploadName, 'application/pdf')

const itemData = (): VaultItemData => ({
  title: PROTECTED.title,
  category: 'report',
  provider: PROTECTED.provider,
  tags: [PROTECTED.tag],
  favorite: false,
  archived: false,
  fileIds: [IMAGE_ID, PDF_ID],
})

const record = (id = ITEM_ID): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date: '2026-03-14',
  data: itemData(),
  createdAt: '2026-03-14T10:00:00Z',
  updatedAt: '2026-03-14T10:00:00Z',
})

const draft = (): VaultDraft => ({
  title: PROTECTED.title,
  category: 'report',
  documentDate: '2026-03-14',
  provider: PROTECTED.provider,
  tags: [PROTECTED.tag],
  favorite: false,
  archived: false,
})

const selectedFile = (): File =>
  new File([new Uint8Array([1, 2, 3])], PROTECTED.uploadName, { type: 'application/pdf' })

const unauthorized = (): ApiError => new ApiError(401, 'Session expired')

/** Mirrors useVaultGate: lock is idempotent and runs sensitive cleanup before it returns. */
function gateController(events: string[]) {
  const cleanups = new Set<() => void>()
  const state = { locked: false, requestsAtLock: null as number | null }
  return {
    status: 'unlocked' as const,
    state,
    touch: vi.fn(),
    lock: vi.fn((reason: VaultLockReason = 'manual') => {
      if (state.locked) return
      state.locked = true
      state.requestsAtLock = requestCount()
      events.push(`lock:${reason}`)
      for (const cleanup of [...cleanups]) cleanup()
    }),
    onLock: vi.fn((cleanup: () => void) => {
      cleanups.add(cleanup)
      return () => {
        cleanups.delete(cleanup)
      }
    }),
  }
}

async function mountVault(events: string[] = []) {
  const gate = gateController(events)
  const mounted = renderHook(() => {
    const vault = useVault({ enabled: true, gate })
    events.push(`render:${vault.actionError ?? 'none'}:${vault.error ?? 'none'}`)
    return vault
  })
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  expect(mounted.result.current.items).toHaveLength(1)
  expect(mounted.result.current.files.size).toBe(2)
  return { ...mounted, gate }
}

type MountedVault = Awaited<ReturnType<typeof mountVault>>

/** Runs one hook operation in its own act scope so each call reads the latest rendered state. */
async function run<T>(operation: () => Promise<T>): Promise<T> {
  let value!: T
  await act(async () => {
    value = await operation()
  })
  return value
}

let listSpy: MockInstance<typeof records.list>
let filesListSpy: MockInstance<typeof filesApi.list>
let createSpy: MockInstance<typeof records.create>
let updateSpy: MockInstance<typeof records.update>
let removeRecordSpy: MockInstance<typeof records.remove>
let uploadSpy: MockInstance<typeof filesApi.upload>
let downloadSpy: MockInstance<typeof filesApi.download>
let removeFileSpy: MockInstance<typeof filesApi.remove>
let reactSpy: MockInstance<typeof defaultBus.react>
let hadCreateObjectUrl = false
let hadRevokeObjectUrl = false

const requestSpies = () => [
  listSpy,
  filesListSpy,
  createSpy,
  updateSpy,
  removeRecordSpy,
  uploadSpy,
  downloadSpy,
  removeFileSpy,
]

const requestCount = (): number =>
  requestSpies().reduce((total, spy) => total + spy.mock.calls.length, 0)

const requestOrders = (): number[] =>
  requestSpies().flatMap((spy) => spy.mock.invocationCallOrder)

beforeEach(() => {
  listSpy = vi.spyOn(records, 'list').mockResolvedValue([record()])
  filesListSpy = vi.spyOn(filesApi, 'list').mockResolvedValue([imageMetadata, pdfMetadata])
  createSpy = vi.spyOn(records, 'create').mockImplementation(async (_type, input) => ({
    ...record(CREATED_ID),
    date: input.date ?? null,
    data: input.data,
  }))
  updateSpy = vi.spyOn(records, 'update').mockImplementation(async (_type, id, input) => ({
    ...record(id),
    date: input.date ?? null,
    data: input.data,
    updatedAt: '2026-03-15T10:00:00Z',
  }))
  removeRecordSpy = vi.spyOn(records, 'remove').mockResolvedValue(undefined)
  uploadSpy = vi.spyOn(filesApi, 'upload').mockResolvedValue(uploadedMetadata)
  downloadSpy = vi.spyOn(filesApi, 'download').mockImplementation(async (id) =>
    new Blob([new Uint8Array([1, 2, 3, 4])], { type: id === IMAGE_ID ? 'image/png' : 'application/pdf' }))
  removeFileSpy = vi.spyOn(filesApi, 'remove').mockResolvedValue(undefined)
  reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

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
  let nextUrl = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:vault-activity-${++nextUrl}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  if (!hadCreateObjectUrl) delete (URL as { createObjectURL?: (blob: Blob) => string }).createObjectURL
  if (!hadRevokeObjectUrl) delete (URL as { revokeObjectURL?: (url: string) => void }).revokeObjectURL
})

const activityCases: Array<[string, (vault: UseVaultResult) => unknown]> = [
  ['keyboard, pointer, or touch input', (vault) => vault.touch()],
  ['search', (vault) => vault.updateQuery({ text: 'report' })],
  ['filter', (vault) => vault.updateQuery({ categories: ['report'], favorite: false })],
  ['sort', (vault) => vault.setQuery({ ...vault.query, sort: 'title' })],
  ['query reset', (vault) => vault.resetQuery()],
  ['list reload', (vault) => vault.reload()],
  ['item-list retry', (vault) => vault.reloadItems()],
  ['metadata-list retry', (vault) => vault.reloadMetadata()],
  ['preview', (vault) => vault.openPreview(IMAGE_ID)],
  ['preview close', (vault) => vault.closePreview()],
  ['download', (vault) => vault.download(PDF_ID)],
  ['upload and create', (vault) => vault.create(draft(), [selectedFile()])],
  ['edit save', (vault) => vault.update(vault.items[0]!, draft())],
  ['favorite', (vault) => vault.toggleFavorite(vault.items[0]!)],
  ['archive', (vault) => vault.toggleArchive(vault.items[0]!)],
  ['file add', (vault) => vault.addFiles(vault.items[0]!, [selectedFile()])],
  ['file removal', (vault) => vault.removeFile(vault.items[0]!, PDF_ID)],
  ['confirmed delete', (vault) => vault.remove(vault.items[0]!)],
  ['delete retry', (vault) => vault.retryDelete()],
  ['cleanup retry', (vault) => vault.retryCleanup('vault-cleanup-unknown')],
  ['error dismissal', (vault) => vault.clearActionError()],
]

type Arrange = (mounted: MountedVault) => Promise<void> | void

const unauthorizedCases: Array<[string, Arrange, (vault: UseVaultResult) => Promise<unknown>]> = [
  ['item-list retry', () => { listSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.reloadItems()],
  ['metadata-list retry', () => { filesListSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.reloadMetadata()],
  ['upload', () => { uploadSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.create(draft(), [selectedFile()])],
  ['create save', () => { createSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.create(draft(), [selectedFile()])],
  ['edit save', () => { updateSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.update(vault.items[0]!, draft())],
  ['favorite', () => { updateSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.toggleFavorite(vault.items[0]!)],
  ['archive', () => { updateSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.toggleArchive(vault.items[0]!)],
  ['file add', () => { updateSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.addFiles(vault.items[0]!, [selectedFile()])],
  ['file removal save', () => { updateSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.removeFile(vault.items[0]!, PDF_ID)],
  ['removed-file delete', () => { removeFileSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.removeFile(vault.items[0]!, PDF_ID)],
  ['item delete', () => { removeRecordSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.remove(vault.items[0]!)],
  ['preview', () => { downloadSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.openPreview(IMAGE_ID)],
  ['download', () => { downloadSpy.mockRejectedValueOnce(unauthorized()) }, (vault) => vault.download(PDF_ID)],
  [
    'cleanup retry',
    async (mounted) => {
      createSpy.mockRejectedValueOnce(new Error('offline'))
      removeFileSpy
        .mockRejectedValueOnce(new Error('offline'))
        .mockRejectedValueOnce(unauthorized())
      await act(async () => {
        await mounted.result.current.create(draft(), [selectedFile()])
      })
      expect(mounted.result.current.pendingCleanup).toHaveLength(1)
    },
    (vault) => vault.retryCleanup(vault.pendingCleanup[0]!.key),
  ],
]

describe('useVault activity, reactions, and authentication expiry', () => {
  it.each(activityCases)('restarts the idle deadline for %s before any request', async (_name, perform) => {
    const mounted = await mountVault()
    // Initial loading is not user activity.
    expect(mounted.gate.touch).not.toHaveBeenCalled()
    const earlierRequests = new Set(requestOrders())

    await act(async () => {
      await perform(mounted.result.current)
    })

    expect(mounted.gate.touch).toHaveBeenCalled()
    const firstTouch = Math.min(...mounted.gate.touch.mock.invocationCallOrder)
    for (const order of requestOrders().filter((entry) => !earlierRequests.has(entry))) {
      expect(order).toBeGreaterThan(firstTouch)
    }
  })

  it('emits the Motivational reaction only after a new item is created', async () => {
    const mounted = await mountVault()
    const vault = () => mounted.result.current
    const item = () => vault().items.find(({ id }) => id === ITEM_ID)!

    // Successful non-create actions.
    expect(await run(() => vault().update(item(), { ...draft(), notes: 'Edited note' })))
      .toMatchObject({ notes: 'Edited note' })
    expect(await run(() => vault().toggleFavorite(item()))).toMatchObject({ favorite: true })
    expect(await run(() => vault().toggleArchive(item()))).toMatchObject({ archived: true })
    expect(await run(() => vault().openPreview(IMAGE_ID))).not.toBeNull()
    act(() => vault().closePreview())
    expect(await run(() => vault().download(PDF_ID))).toBe(true)
    expect(await run(() => vault().addFiles(item(), [selectedFile()])))
      .toMatchObject({ fileIds: [IMAGE_ID, PDF_ID, NEW_FILE_ID] })
    expect(await run(() => vault().removeFile(item(), NEW_FILE_ID)))
      .toMatchObject({ status: 'removed' })

    // Failed actions, including a failed create.
    updateSpy.mockRejectedValueOnce(new Error('offline'))
    expect(await run(() => vault().update(item(), draft()))).toBeNull()
    createSpy.mockRejectedValueOnce(new Error('offline'))
    expect(await run(() => vault().create(draft(), [selectedFile()]))).toBeNull()
    removeRecordSpy.mockRejectedValueOnce(new Error('offline'))
    expect(await run(() => vault().remove(item()))).toBe(false)
    downloadSpy.mockRejectedValueOnce(new Error('offline'))
    expect(await run(() => vault().download(PDF_ID))).toBe(false)

    // A successful confirmed delete through retry.
    expect(await run(() => vault().retryDelete())).toBe(true)
    expect(vault().items).toEqual([])
    expect(reactSpy).not.toHaveBeenCalled()

    expect(await run(() => vault().create(draft(), [selectedFile()])))
      .toMatchObject({ id: CREATED_ID })

    expect(reactSpy).toHaveBeenCalledTimes(1)
    expect(reactSpy).toHaveBeenCalledWith('motivational', { line: VAULT_CREATE_REACTION_LINE })
    const reactionText = JSON.stringify(reactSpy.mock.calls)
    for (const value of Object.values(PROTECTED)) expect(reactionText).not.toContain(value)
  })

  it.each(unauthorizedCases)(
    'locks and clears the session before a %s 401 can publish an error',
    async (_name, arrange, perform) => {
      const events: string[] = []
      const mounted = await mountVault(events)
      await arrange(mounted)
      events.length = 0

      const outcome = await run(() => perform(mounted.result.current))
      events.push('settled')

      expect([null, false, undefined]).toContain(outcome)
      expect(mounted.gate.lock).toHaveBeenCalledTimes(1)
      expect(mounted.gate.lock).toHaveBeenCalledWith('expired')
      expect(events.filter((entry) => entry.startsWith('lock:'))).toEqual(['lock:expired'])
      expect(events.indexOf('lock:expired')).toBeLessThan(events.indexOf('settled'))
      // No render after the action started ever exposed an action, list, or authentication error.
      expect(events.filter((entry) => entry.startsWith('render:') && entry !== 'render:none:none'))
        .toEqual([])
      // The failed request is the last protected request of the ended session.
      expect(mounted.gate.state.requestsAtLock).not.toBeNull()
      expect(requestCount()).toBe(mounted.gate.state.requestsAtLock)
      expect(mounted.result.current).toMatchObject({
        items: [],
        visible: [],
        preview: null,
        uploadProgress: null,
        protectedPendingDisplay: null,
        pendingCleanup: [],
        pendingDeleteRetry: null,
        action: null,
        actionStatus: 'idle',
        actionLoading: false,
        actionError: null,
        error: null,
      })
      expect(mounted.result.current.files.size).toBe(0)
      expect(reactSpy).not.toHaveBeenCalled()
    },
  )
})
