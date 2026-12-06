import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { ApiError } from '../lib/api'
import { defaultBus } from '../lib/bunny/reactionBus'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_CLEANUP_ERROR,
  VAULT_DELETE_ERROR,
  VAULT_FAVORITE_ERROR,
} from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultDraft, VaultItem, VaultItemData, VaultQuery } from '../lib/vault'

const EXCLUSIVE_FILE_ID = '11111111-1111-4111-8111-111111111111'
const SHARED_FILE_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_FILE_ID = '33333333-3333-4333-8333-333333333333'
const FIRST_ITEM_ID = 'vault-item-first'
const SECOND_ITEM_ID = 'vault-item-second'

const metadata = (id: string, originalName: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType: 'application/pdf',
  sizeBytes: 4,
  originalName,
  createdAt: '2026-03-15T10:00:00Z',
})

const itemData = (
  title: string,
  fileIds: string[],
  overrides: Partial<VaultItemData> = {},
): VaultItemData => ({
  title,
  category: 'report',
  provider: `${title} provider`,
  notes: `${title} notes`,
  tags: ['shared', title.split(' ')[0]!.toLowerCase()],
  favorite: false,
  archived: false,
  fileIds,
  ...overrides,
})

const record = (
  id: string,
  data: VaultItemData,
  date: string | null,
  createdAt: string,
  updatedAt = createdAt,
): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date,
  data,
  createdAt,
  updatedAt,
})

const firstRecord = () => record(
  FIRST_ITEM_ID,
  itemData('Alpha report', [EXCLUSIVE_FILE_ID, SHARED_FILE_ID], {
    provider: 'North Clinic',
    notes: 'Annual report',
  }),
  '2026-03-10',
  '2026-03-15T10:00:00Z',
)

const secondRecord = () => record(
  SECOND_ITEM_ID,
  itemData('Beta scan', [SHARED_FILE_ID, OTHER_FILE_ID], {
    category: 'scan',
    provider: 'South Clinic',
    notes: 'Follow-up scan',
    favorite: true,
    archived: true,
  }),
  '2026-03-12',
  '2026-03-16T10:00:00Z',
)

const allMetadata = () => [
  metadata(EXCLUSIVE_FILE_ID, 'alpha.pdf'),
  metadata(SHARED_FILE_ID, 'shared.pdf'),
  metadata(OTHER_FILE_ID, 'beta.pdf'),
]

const dataFromItem = (item: VaultItem, overrides: Partial<VaultItemData> = {}): VaultItemData => ({
  title: item.title,
  category: item.category,
  favorite: item.favorite,
  archived: item.archived,
  fileIds: [...item.fileIds],
  ...(item.provider === undefined ? {} : { provider: item.provider }),
  ...(item.notes === undefined ? {} : { notes: item.notes }),
  ...(item.tags === undefined ? {} : { tags: [...item.tags] }),
  ...overrides,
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

function gateController() {
  return {
    status: 'unlocked' as const,
    touch: vi.fn(),
    lock: vi.fn(),
    onLock: vi.fn((_cleanup: () => void) => () => undefined),
  }
}

async function mountVault(
  itemRecords: RecordView<VaultItemData>[] = [firstRecord(), secondRecord()],
  fileMetadata: FileMeta[] = allMetadata(),
) {
  vi.mocked(records.list).mockResolvedValueOnce(itemRecords)
  vi.mocked(filesApi.list).mockResolvedValueOnce(fileMetadata)
  const gate = gateController()
  const mounted = renderHook(() => useVault({ enabled: true, gate }))
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  expect(mounted.result.current.items).toHaveLength(itemRecords.length)
  return { ...mounted, gate }
}

function expectNoCompleteSuccess(
  mounted: Awaited<ReturnType<typeof mountVault>>,
  reactSpy: MockInstance<typeof defaultBus.react>,
): void {
  expect(mounted.result.current.actionStatus).toBe('failed')
  const exposedMessage = JSON.stringify({
    error: mounted.result.current.actionError,
    pending: mounted.result.current.protectedPendingDisplay,
  })
  expect(exposedMessage).not.toMatch(/\b(?:success|successful|successfully|completed)\b/i)
  expect(reactSpy).not.toHaveBeenCalled()
}

let updateRecordSpy: MockInstance<typeof records.update>
let removeRecordSpy: MockInstance<typeof records.remove>
let removeFileSpy: MockInstance<typeof filesApi.remove>
let reactSpy: MockInstance<typeof defaultBus.react>

beforeEach(() => {
  vi.spyOn(records, 'list')
  vi.spyOn(filesApi, 'list')
  updateRecordSpy = vi.spyOn(records, 'update')
  removeRecordSpy = vi.spyOn(records, 'remove')
  removeFileSpy = vi.spyOn(filesApi, 'remove')
  reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useVault CRUD, remove-file, and transactional deletion', () => {
  it('owns search/filter/sort state and derives visible items without mutating caller queries', async () => {
    const mounted = await mountVault()

    expect(mounted.result.current.visible.map(({ id }) => id)).toEqual([
      SECOND_ITEM_ID,
      FIRST_ITEM_ID,
    ])

    act(() => {
      mounted.result.current.updateQuery({
        text: '  NORTH  ',
        categories: ['report'],
        favorite: false,
        archived: false,
        tag: 'alpha',
        from: '2026-03-09',
        to: '2026-03-11',
        sort: 'title',
      })
    })

    expect(mounted.result.current.query).toEqual({
      text: '  NORTH  ',
      categories: ['report'],
      favorite: false,
      archived: false,
      tag: 'alpha',
      from: '2026-03-09',
      to: '2026-03-11',
      sort: 'title',
    })
    expect(mounted.result.current.visible.map(({ id }) => id)).toEqual([FIRST_ITEM_ID])

    const replacement: VaultQuery = {
      text: 'follow-UP',
      categories: ['scan'],
      favorite: true,
      archived: true,
      tag: 'shared',
      from: '2026-03-12',
      to: '2026-03-12',
      sort: 'document_oldest',
    }
    act(() => mounted.result.current.setQuery(replacement))
    replacement.categories.push('lab')

    expect(mounted.result.current.query.categories).toEqual(['scan'])
    expect(mounted.result.current.visible.map(({ id }) => id)).toEqual([SECOND_ITEM_ID])

    act(() => mounted.result.current.resetQuery())
    expect(mounted.result.current.query).toEqual({
      text: '',
      categories: [],
      favorite: null,
      archived: null,
      tag: null,
      from: null,
      to: null,
      sort: 'document_newest',
    })
    expect(mounted.result.current.visible.map(({ id }) => id)).toEqual([
      SECOND_ITEM_ID,
      FIRST_ITEM_ID,
    ])
    expect(updateRecordSpy).not.toHaveBeenCalled()
    expect(removeRecordSpy).not.toHaveBeenCalled()
    expect(mounted.gate.touch).toHaveBeenCalledTimes(3)
  })

  it('reconciles edit, favorite, unfavorite, archive, and restore only from authoritative responses', async () => {
    const editResponse = deferred<RecordView<VaultItemData>>()
    updateRecordSpy.mockReturnValueOnce(editResponse.promise)
    const mounted = await mountVault()
    const original = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!
    const draft: VaultDraft = {
      title: '  Edited locally  ',
      category: 'lab',
      documentDate: '2026-03-11',
      provider: '  Edited provider  ',
      notes: '  Edited notes  ',
      tags: [' edited '],
      favorite: false,
      archived: false,
    }

    let editOperation!: Promise<VaultItem | null>
    act(() => {
      editOperation = mounted.result.current.update(original, draft)
    })

    expect(mounted.result.current.actionStatus).toBe('saving')
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)).toEqual(original)
    expect(updateRecordSpy).toHaveBeenLastCalledWith('vault_item', FIRST_ITEM_ID, {
      date: '2026-03-11',
      data: {
        title: 'Edited locally',
        category: 'lab',
        provider: '  Edited provider  ',
        notes: '  Edited notes  ',
        tags: ['edited'],
        favorite: false,
        archived: false,
        fileIds: [EXCLUSIVE_FILE_ID, SHARED_FILE_ID],
      },
    }, { care: true })

    const authoritativeEdit = record(
      FIRST_ITEM_ID,
      itemData('Server canonical edit', [EXCLUSIVE_FILE_ID, SHARED_FILE_ID], {
        category: 'lab',
        provider: 'Server provider',
        notes: 'Server notes',
        tags: ['edited'],
      }),
      '2026-03-11',
      original.createdAt,
      '2026-03-17T10:00:00Z',
    )
    await act(async () => {
      editResponse.resolve(authoritativeEdit)
      expect(await editOperation).toMatchObject({ title: 'Server canonical edit' })
    })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID))
      .toMatchObject({ title: 'Server canonical edit', provider: 'Server provider' })

    const saveBooleanChange = async (
      field: 'favorite' | 'archived',
      expected: boolean,
      invoke: (item: VaultItem) => Promise<VaultItem | null>,
    ): Promise<void> => {
      const before = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!
      const response = deferred<RecordView<VaultItemData>>()
      updateRecordSpy.mockReturnValueOnce(response.promise)
      let operation!: Promise<VaultItem | null>
      act(() => {
        operation = invoke(before)
      })

      expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.[field])
        .toBe(!expected)
      expect(mounted.result.current.actionStatus).toBe('saving')

      await act(async () => {
        response.resolve(record(
          FIRST_ITEM_ID,
          dataFromItem(before, { [field]: expected }),
          before.date,
          before.createdAt,
          '2026-03-18T10:00:00Z',
        ))
        expect(await operation).toMatchObject({ [field]: expected })
      })
      expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.[field])
        .toBe(expected)
    }

    await saveBooleanChange(
      'favorite',
      true,
      (item) => mounted.result.current.toggleFavorite(item),
    )
    await saveBooleanChange(
      'favorite',
      false,
      (item) => mounted.result.current.toggleFavorite(item),
    )
    await saveBooleanChange(
      'archived',
      true,
      (item) => mounted.result.current.toggleArchive(item),
    )
    await saveBooleanChange(
      'archived',
      false,
      (item) => mounted.result.current.toggleArchive(item),
    )

    const beforeFailure = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!
    updateRecordSpy.mockRejectedValueOnce(new Error('offline'))
    await act(async () => {
      expect(await mounted.result.current.toggleFavorite(beforeFailure)).toBeNull()
    })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)).toEqual(beforeFailure)
    expect(mounted.result.current.actionError).toBe(VAULT_FAVORITE_ERROR)
    expectNoCompleteSuccess(mounted, reactSpy)
  })

  it('PUTs the reduced file list before deletion and changes local state only after both responses', async () => {
    const putResponse = deferred<RecordView<VaultItemData>>()
    const events: string[] = []
    updateRecordSpy.mockImplementationOnce(async () => {
      events.push('record:put')
      return putResponse.promise
    })
    removeFileSpy.mockImplementationOnce(async (fileId) => {
      events.push(`file:delete:${fileId}`)
    })
    const mounted = await mountVault()
    const original = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!

    let operation!: Promise<Awaited<ReturnType<typeof mounted.result.current.removeFile>>>
    act(() => {
      operation = mounted.result.current.removeFile(original, EXCLUSIVE_FILE_ID)
    })

    expect(events).toEqual(['record:put'])
    expect(removeFileSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.fileIds)
      .toEqual([EXCLUSIVE_FILE_ID, SHARED_FILE_ID])
    expect(mounted.result.current.files.has(EXCLUSIVE_FILE_ID)).toBe(true)

    const authoritative = record(
      FIRST_ITEM_ID,
      dataFromItem(original, { fileIds: [SHARED_FILE_ID] }),
      original.date,
      original.createdAt,
      '2026-03-18T11:00:00Z',
    )
    await act(async () => {
      putResponse.resolve(authoritative)
      expect(await operation).toEqual({
        status: 'removed',
        item: expect.objectContaining({ fileIds: [SHARED_FILE_ID] }),
      })
    })

    expect(events).toEqual(['record:put', `file:delete:${EXCLUSIVE_FILE_ID}`])
    expect(updateRecordSpy).toHaveBeenCalledWith('vault_item', FIRST_ITEM_ID, {
      date: original.date,
      data: expect.objectContaining({ fileIds: [SHARED_FILE_ID] }),
    }, { care: true })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.fileIds)
      .toEqual([SHARED_FILE_ID])
    expect(mounted.result.current.files.has(EXCLUSIVE_FILE_ID)).toBe(false)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(reactSpy).not.toHaveBeenCalled()
  })

  it('guards the only file without PUT, DELETE, local mutation, or a success reaction', async () => {
    const onlyRecord = record(
      FIRST_ITEM_ID,
      itemData('Only document', [EXCLUSIVE_FILE_ID]),
      '2026-03-10',
      '2026-03-15T10:00:00Z',
    )
    const mounted = await mountVault(
      [onlyRecord],
      [metadata(EXCLUSIVE_FILE_ID, 'only.pdf')],
    )
    const original = mounted.result.current.items[0]!

    await act(async () => {
      expect(await mounted.result.current.removeFile(original, EXCLUSIVE_FILE_ID)).toEqual({
        status: 'only-file',
        item: original,
      })
    })

    expect(updateRecordSpy).not.toHaveBeenCalled()
    expect(removeFileSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.items).toEqual([original])
    expect(mounted.result.current.files.has(EXCLUSIVE_FILE_ID)).toBe(true)
    expect(mounted.result.current.actionError).toBeNull()
    expect(reactSpy).not.toHaveBeenCalled()
  })

  it('retains a failed post-PUT delete as cleanup-pending work and retries only that file', async () => {
    updateRecordSpy.mockImplementationOnce(async (_type, _id, input) => record(
      FIRST_ITEM_ID,
      input.data as VaultItemData,
      input.date ?? null,
      firstRecord().createdAt,
      '2026-03-18T12:00:00Z',
    ))
    removeFileSpy
      .mockRejectedValueOnce(new Error('file delete unavailable'))
      .mockResolvedValueOnce(undefined)
    const mounted = await mountVault()
    const original = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!

    let result: Awaited<ReturnType<typeof mounted.result.current.removeFile>> = null
    await act(async () => {
      result = await mounted.result.current.removeFile(original, EXCLUSIVE_FILE_ID)
    })

    expect(result).toEqual({
      status: 'cleanup-pending',
      item: expect.objectContaining({ fileIds: [SHARED_FILE_ID] }),
    })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.fileIds)
      .toEqual([SHARED_FILE_ID])
    expect(mounted.result.current.files.has(EXCLUSIVE_FILE_ID)).toBe(true)
    expect(mounted.result.current.pendingCleanup).toEqual([
      expect.objectContaining({ fileIds: [EXCLUSIVE_FILE_ID] }),
    ])
    expect(mounted.result.current.actionError).toBe(VAULT_CLEANUP_ERROR)
    expectNoCompleteSuccess(mounted, reactSpy)

    const cleanupKey = mounted.result.current.pendingCleanup[0]!.key
    await act(async () => {
      expect(await mounted.result.current.retryCleanup(cleanupKey)).toBe(true)
    })

    expect(removeFileSpy).toHaveBeenCalledTimes(2)
    expect(removeFileSpy).toHaveBeenNthCalledWith(1, EXCLUSIVE_FILE_ID)
    expect(removeFileSpy).toHaveBeenNthCalledWith(2, EXCLUSIVE_FILE_ID)
    expect(mounted.result.current.pendingCleanup).toEqual([])
    expect(mounted.result.current.actionError).toBeNull()
    expect(mounted.result.current.actionStatus).toBe('idle')
    expect(reactSpy).not.toHaveBeenCalled()
  })

  it('waits for exact-204 transactional deletion and keeps metadata shared by another item', async () => {
    const deletion = deferred<void>()
    removeRecordSpy.mockReturnValueOnce(deletion.promise)
    const mounted = await mountVault()
    const selected = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!

    let operation!: Promise<boolean>
    act(() => {
      operation = mounted.result.current.remove(selected)
    })

    expect(removeRecordSpy).toHaveBeenCalledWith(
      'vault_item',
      FIRST_ITEM_ID,
      { requireNoContent: true },
    )
    expect(mounted.result.current.actionStatus).toBe('deleting')
    expect(mounted.result.current.items).toHaveLength(2)
    expect(mounted.result.current.files.size).toBe(3)

    await act(async () => {
      deletion.resolve(undefined)
      expect(await operation).toBe(true)
    })

    expect(mounted.result.current.items.map(({ id }) => id)).toEqual([SECOND_ITEM_ID])
    expect(mounted.result.current.files.has(EXCLUSIVE_FILE_ID)).toBe(false)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(mounted.result.current.files.has(OTHER_FILE_ID)).toBe(true)
    expect(removeFileSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.pendingDeleteRetry).toBeNull()
    expect(mounted.result.current.actionError).toBeNull()
    expect(reactSpy).not.toHaveBeenCalled()
  })

  it('retains item and metadata on non-204 delete failure, reports no complete success, and retries', async () => {
    const retryResponse = deferred<void>()
    removeRecordSpy
      .mockRejectedValueOnce(new ApiError(200, 'Expected response status 204 but received 200'))
      .mockReturnValueOnce(retryResponse.promise)
    const mounted = await mountVault()
    const selected = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!

    await act(async () => {
      expect(await mounted.result.current.remove(selected)).toBe(false)
    })

    expect(mounted.result.current.items).toHaveLength(2)
    expect(mounted.result.current.files.size).toBe(3)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(mounted.result.current.pendingDeleteRetry).toMatchObject({ id: FIRST_ITEM_ID })
    expect(mounted.result.current.actionError).toBe(VAULT_DELETE_ERROR)
    expectNoCompleteSuccess(mounted, reactSpy)

    let retryOperation!: Promise<boolean>
    act(() => {
      retryOperation = mounted.result.current.retryDelete()
    })
    expect(mounted.result.current.actionStatus).toBe('deleting')
    expect(mounted.result.current.items).toHaveLength(2)
    expect(mounted.result.current.files.size).toBe(3)

    await act(async () => {
      retryResponse.resolve(undefined)
      expect(await retryOperation).toBe(true)
    })

    expect(removeRecordSpy.mock.calls).toEqual([
      ['vault_item', FIRST_ITEM_ID, { requireNoContent: true }],
      ['vault_item', FIRST_ITEM_ID, { requireNoContent: true }],
    ])
    expect(mounted.result.current.items.map(({ id }) => id)).toEqual([SECOND_ITEM_ID])
    expect(mounted.result.current.files.has(EXCLUSIVE_FILE_ID)).toBe(false)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(mounted.result.current.pendingDeleteRetry).toBeNull()
    expect(mounted.result.current.actionError).toBeNull()
    expect(reactSpy).not.toHaveBeenCalled()
  })
})
