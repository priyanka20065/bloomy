import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_ADD_FILES_ERROR,
  VAULT_CLEANUP_ERROR,
  VAULT_UPDATE_ERROR,
} from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultDraft, VaultItemData } from '../lib/vault'

const EXISTING_ID_1 = '11111111-1111-4111-8111-111111111111'
const EXISTING_ID_2 = '22222222-2222-4222-8222-222222222222'
const NEW_ID_1 = '33333333-3333-4333-8333-333333333333'
const NEW_ID_2 = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = 'vault-item-1'

const metadata = (id: string, originalName: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType: 'application/pdf',
  sizeBytes: 3,
  originalName,
  createdAt: '2026-03-13T10:00:00Z',
})

const selectedFile = (name: string): File =>
  new File([new Uint8Array([1, 2, 3])], name, { type: 'application/pdf' })

const itemData = (
  fileIds: string[] = [EXISTING_ID_1, EXISTING_ID_2],
  overrides: Partial<VaultItemData> = {},
): VaultItemData => ({
  title: 'Saved title',
  category: 'report',
  provider: 'Saved provider',
  notes: 'Saved notes',
  tags: ['saved'],
  favorite: false,
  archived: false,
  fileIds,
  ...overrides,
})

const record = (
  data: VaultItemData,
  overrides: Partial<RecordView<VaultItemData>> = {},
): RecordView<VaultItemData> => ({
  id: ITEM_ID,
  type: 'vault_item',
  clientId: 'vault-client-id',
  date: '2026-03-12',
  data,
  createdAt: '2026-03-13T10:00:00Z',
  updatedAt: '2026-03-13T10:01:00Z',
  ...overrides,
})

const draft = (overrides: Partial<VaultDraft> = {}): VaultDraft => ({
  title: '  Edited title  ',
  category: 'lab',
  documentDate: '2026-03-11',
  provider: '  Edited provider  ',
  notes: '  Edited notes  ',
  tags: [' edited '],
  favorite: true,
  archived: false,
  ...overrides,
})

function gateController() {
  return {
    status: 'unlocked' as const,
    onLock: vi.fn((_cleanup: () => void) => () => undefined),
    touch: vi.fn(),
    lock: vi.fn(),
  }
}

async function mountVault(initial = itemData()) {
  vi.spyOn(records, 'list').mockResolvedValue([record(initial)])
  vi.spyOn(filesApi, 'list').mockResolvedValue(
    initial.fileIds.map((id, index) => metadata(id, `existing-${index + 1}.pdf`)),
  )
  const gate = gateController()
  const mounted = renderHook(() => useVault({ enabled: true, gate }))
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  expect(mounted.result.current.items).toHaveLength(1)
  return { ...mounted, gate }
}

beforeEach(() => {
  vi.spyOn(filesApi, 'upload')
  vi.spyOn(filesApi, 'remove')
  vi.spyOn(records, 'update')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useVault update and file ordering', () => {
  it('updates metadata with the existing fileIds and reconciles only the server response', async () => {
    const input = draft()
    const before = structuredClone(input)
    const serverData = itemData([EXISTING_ID_1, EXISTING_ID_2], {
      title: 'Server canonical title',
      category: 'lab',
      provider: 'Server canonical provider',
      tags: ['edited'],
      favorite: true,
    })
    vi.mocked(records.update).mockResolvedValue(record(serverData, {
      date: '2026-03-11',
      updatedAt: '2026-03-13T10:02:00Z',
    }))
    const mounted = await mountVault()
    const original = mounted.result.current.items[0]

    let saved: Awaited<ReturnType<typeof mounted.result.current.update>> = null
    await act(async () => {
      saved = await mounted.result.current.update(original, input)
    })

    expect(input).toEqual(before)
    expect(records.update).toHaveBeenCalledWith('vault_item', ITEM_ID, {
      date: '2026-03-11',
      data: {
        title: 'Edited title',
        category: 'lab',
        provider: '  Edited provider  ',
        notes: '  Edited notes  ',
        tags: ['edited'],
        favorite: true,
        archived: false,
        fileIds: [EXISTING_ID_1, EXISTING_ID_2],
      },
    }, { care: true })
    expect(saved).toMatchObject(serverData)
    expect(mounted.result.current.items[0]).toMatchObject(serverData)
    expect(mounted.result.current.items[0]?.title).toBe('Server canonical title')
    expect(filesApi.upload).not.toHaveBeenCalled()
    expect(filesApi.remove).not.toHaveBeenCalled()
    expect(mounted.result.current.actionStatus).toBe('idle')
    expect(mounted.result.current.actionError).toBeNull()
  })

  it('preserves the draft and last saved item when metadata PUT fails', async () => {
    vi.mocked(records.update).mockRejectedValue(new Error('offline'))
    const mounted = await mountVault()
    const original = mounted.result.current.items[0]
    const input = draft()
    const before = structuredClone(input)

    let saved: Awaited<ReturnType<typeof mounted.result.current.update>> = original
    await act(async () => {
      saved = await mounted.result.current.update(original, input)
    })

    expect(saved).toBeNull()
    expect(input).toEqual(before)
    expect(mounted.result.current.items).toEqual([original])
    expect(mounted.result.current.actionError).toBe(VAULT_UPDATE_ERROR)
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(filesApi.upload).not.toHaveBeenCalled()
    expect(filesApi.remove).not.toHaveBeenCalled()
  })

  it('uploads all additions before PUT and never changes the caller item or selected files', async () => {
    const events: string[] = []
    const first = selectedFile('new-one.pdf')
    const second = selectedFile('new-two.pdf')
    vi.mocked(filesApi.upload)
      .mockImplementationOnce(async () => {
        events.push('upload:new-one.pdf')
        return metadata(NEW_ID_1, 'server-one.pdf')
      })
      .mockImplementationOnce(async () => {
        events.push('upload:new-two.pdf')
        return metadata(NEW_ID_2, 'server-two.pdf')
      })
    vi.mocked(records.update).mockImplementation(async (_type, _id, input) => {
      events.push('record:update')
      return record(input.data as VaultItemData)
    })
    const mounted = await mountVault(itemData([EXISTING_ID_1]))
    const original = mounted.result.current.items[0]
    const originalSnapshot = structuredClone(original)
    const names = [first.name, second.name]

    const saved = await act(async () =>
      mounted.result.current.addFiles(original, [first, second]))

    expect(events).toEqual(['upload:new-one.pdf', 'upload:new-two.pdf', 'record:update'])
    expect(filesApi.upload).toHaveBeenNthCalledWith(1, first, 'vault', first.name)
    expect(filesApi.upload).toHaveBeenNthCalledWith(2, second, 'vault', second.name)
    expect(records.update).toHaveBeenCalledWith('vault_item', ITEM_ID, {
      date: '2026-03-12',
      data: expect.objectContaining({
        fileIds: [EXISTING_ID_1, NEW_ID_1, NEW_ID_2],
      }),
    }, { care: true })
    expect(original).toEqual(originalSnapshot)
    expect([first.name, second.name]).toEqual(names)
    expect(saved?.fileIds).toEqual([EXISTING_ID_1, NEW_ID_1, NEW_ID_2])
    expect(mounted.result.current.files.get(NEW_ID_1)).toEqual(metadata(NEW_ID_1, 'server-one.pdf'))
    expect(mounted.result.current.files.get(NEW_ID_2)).toEqual(metadata(NEW_ID_2, 'server-two.pdf'))
    expect(filesApi.remove).not.toHaveBeenCalled()
    expect(mounted.result.current.uploadProgress).toBeNull()
  })

  it('compensates only newly uploaded ids after add-file PUT failure and retains failed cleanup', async () => {
    vi.mocked(filesApi.upload)
      .mockResolvedValueOnce(metadata(NEW_ID_1, 'server-one.pdf'))
      .mockResolvedValueOnce(metadata(NEW_ID_2, 'server-two.pdf'))
    vi.mocked(records.update).mockRejectedValue(new Error('PUT failed'))
    vi.mocked(filesApi.remove)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('cleanup failed'))
      .mockResolvedValueOnce(undefined)
    const mounted = await mountVault(itemData([EXISTING_ID_1, EXISTING_ID_2]))
    const original = mounted.result.current.items[0]

    let saved: Awaited<ReturnType<typeof mounted.result.current.addFiles>> = original
    await act(async () => {
      saved = await mounted.result.current.addFiles(
        original,
        [selectedFile('new-one.pdf'), selectedFile('new-two.pdf')],
      )
    })

    expect(saved).toBeNull()
    expect(mounted.result.current.items).toEqual([original])
    expect(filesApi.remove).toHaveBeenCalledTimes(2)
    expect(vi.mocked(filesApi.remove).mock.calls.map(([id]) => id)).toEqual([NEW_ID_1, NEW_ID_2])
    expect(vi.mocked(filesApi.remove).mock.calls.flat()).not.toContain(EXISTING_ID_1)
    expect(vi.mocked(filesApi.remove).mock.calls.flat()).not.toContain(EXISTING_ID_2)
    expect(mounted.result.current.actionError).toBe(VAULT_ADD_FILES_ERROR)
    expect(mounted.result.current.pendingCleanup).toEqual([
      expect.objectContaining({ fileIds: [NEW_ID_2] }),
    ])

    const cleanupKey = mounted.result.current.pendingCleanup[0]?.key
    expect(cleanupKey).toBeTruthy()
    await act(async () => {
      expect(await mounted.result.current.retryCleanup(cleanupKey!)).toBe(true)
    })
    expect(vi.mocked(filesApi.remove).mock.calls.map(([id]) => id)).toEqual([
      NEW_ID_1,
      NEW_ID_2,
      NEW_ID_2,
    ])
    expect(mounted.result.current.pendingCleanup).toEqual([])
  })

  it('PUTs a reduced non-empty fileIds list before deleting the removed file', async () => {
    const events: string[] = []
    vi.mocked(records.update).mockImplementation(async (_type, _id, input) => {
      events.push('record:update')
      return record(input.data as VaultItemData)
    })
    vi.mocked(filesApi.remove).mockImplementation(async (id) => {
      events.push(`file:delete:${id}`)
    })
    const mounted = await mountVault()
    const original = mounted.result.current.items[0]

    let result: Awaited<ReturnType<typeof mounted.result.current.removeFile>> = null
    await act(async () => {
      result = await mounted.result.current.removeFile(original, EXISTING_ID_1)
    })

    expect(events).toEqual(['record:update', `file:delete:${EXISTING_ID_1}`])
    expect(records.update).toHaveBeenCalledWith('vault_item', ITEM_ID, {
      date: '2026-03-12',
      data: expect.objectContaining({ fileIds: [EXISTING_ID_2] }),
    }, { care: true })
    expect(result).toEqual({
      status: 'removed',
      item: expect.objectContaining({ fileIds: [EXISTING_ID_2] }),
    })
    expect(mounted.result.current.items[0]?.fileIds).toEqual([EXISTING_ID_2])
    expect(mounted.result.current.files.has(EXISTING_ID_1)).toBe(false)
    expect(mounted.result.current.files.has(EXISTING_ID_2)).toBe(true)
  })

  it('returns only-file without PUT or DELETE so a zero-file item cannot be persisted', async () => {
    const mounted = await mountVault(itemData([EXISTING_ID_1]))
    const original = mounted.result.current.items[0]

    let result: Awaited<ReturnType<typeof mounted.result.current.removeFile>> = null
    await act(async () => {
      result = await mounted.result.current.removeFile(original, EXISTING_ID_1)
    })

    expect(result).toEqual({ status: 'only-file', item: original })
    expect(records.update).not.toHaveBeenCalled()
    expect(filesApi.remove).not.toHaveBeenCalled()
    expect(mounted.result.current.items[0]?.fileIds).toEqual([EXISTING_ID_1])
  })

  it('keeps a failed post-PUT file deletion as retryable in-memory cleanup', async () => {
    vi.mocked(records.update).mockImplementation(async (_type, _id, input) =>
      record(input.data as VaultItemData))
    vi.mocked(filesApi.remove)
      .mockRejectedValueOnce(new Error('delete unavailable'))
      .mockResolvedValueOnce(undefined)
    const mounted = await mountVault()
    const original = mounted.result.current.items[0]

    let result: Awaited<ReturnType<typeof mounted.result.current.removeFile>> = null
    await act(async () => {
      result = await mounted.result.current.removeFile(original, EXISTING_ID_1)
    })

    expect(result).toEqual({
      status: 'cleanup-pending',
      item: expect.objectContaining({ fileIds: [EXISTING_ID_2] }),
    })
    expect(mounted.result.current.items[0]?.fileIds).toEqual([EXISTING_ID_2])
    expect(mounted.result.current.files.has(EXISTING_ID_1)).toBe(true)
    expect(mounted.result.current.actionError).toBe(VAULT_CLEANUP_ERROR)
    expect(mounted.result.current.pendingCleanup).toEqual([
      expect.objectContaining({ fileIds: [EXISTING_ID_1] }),
    ])

    const cleanupKey = mounted.result.current.pendingCleanup[0]?.key
    await act(async () => {
      expect(await mounted.result.current.retryCleanup(cleanupKey!)).toBe(true)
    })
    expect(filesApi.remove).toHaveBeenCalledTimes(2)
    expect(filesApi.remove).toHaveBeenNthCalledWith(2, EXISTING_ID_1)
    expect(mounted.result.current.pendingCleanup).toEqual([])
  })
})
