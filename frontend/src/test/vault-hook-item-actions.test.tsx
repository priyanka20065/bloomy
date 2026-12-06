import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_ARCHIVE_ERROR,
  VAULT_DELETE_ERROR,
} from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultItemData, VaultQuery } from '../lib/vault'

const UNIQUE_FILE_ID = '11111111-1111-4111-8111-111111111111'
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
  tags: [title.toLowerCase()],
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
): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date,
  data,
  createdAt,
  updatedAt: createdAt,
})

const firstRecord = () => record(
  FIRST_ITEM_ID,
  itemData('Alpha report', [UNIQUE_FILE_ID, SHARED_FILE_ID]),
  '2026-03-10',
  '2026-03-15T10:00:00Z',
)

const secondRecord = () => record(
  SECOND_ITEM_ID,
  itemData('Beta scan', [SHARED_FILE_ID, OTHER_FILE_ID], {
    category: 'scan',
    favorite: true,
  }),
  '2026-03-12',
  '2026-03-16T10:00:00Z',
)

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
  const gate = gateController()
  const mounted = renderHook(() => useVault({ enabled: true, gate }))
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  expect(mounted.result.current.items).toHaveLength(2)
  return { ...mounted, gate }
}

let removeRecordSpy: MockInstance<typeof records.remove>
let removeFileSpy: MockInstance<typeof filesApi.remove>
let revokeObjectUrlSpy: MockInstance<typeof URL.revokeObjectURL>
let hadRevokeObjectUrl = false

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue([firstRecord(), secondRecord()])
  vi.spyOn(filesApi, 'list').mockResolvedValue([
    metadata(UNIQUE_FILE_ID, 'unique.pdf'),
    metadata(SHARED_FILE_ID, 'shared.pdf'),
    metadata(OTHER_FILE_ID, 'other.pdf'),
  ])
  vi.spyOn(records, 'update')
  removeRecordSpy = vi.spyOn(records, 'remove')
  removeFileSpy = vi.spyOn(filesApi, 'remove')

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
  if (!hadRevokeObjectUrl) {
    delete (URL as { revokeObjectURL?: (url: string) => void }).revokeObjectURL
  }
})

describe('useVault item actions and query state', () => {
  it('owns page-local search/filter/sort state and derives the visible projection', async () => {
    const mounted = await mountVault()

    expect(mounted.result.current.visible.map(({ id }) => id)).toEqual([
      SECOND_ITEM_ID,
      FIRST_ITEM_ID,
    ])

    act(() => {
      mounted.result.current.updateQuery({
        text: '  ALPHA  ',
        favorite: false,
        categories: ['report'],
        sort: 'title',
      })
    })

    expect(mounted.result.current.query).toMatchObject({
      text: '  ALPHA  ',
      favorite: false,
      categories: ['report'],
      sort: 'title',
    })
    expect(mounted.result.current.visible.map(({ id }) => id)).toEqual([FIRST_ITEM_ID])

    const replacement: VaultQuery = {
      ...mounted.result.current.query,
      text: '',
      categories: [],
      favorite: true,
      archived: null,
      tag: null,
      from: null,
      to: null,
      sort: 'created_newest' as const,
    }
    act(() => mounted.result.current.setQuery(replacement))
    replacement.categories.push('lab')

    expect(mounted.result.current.query.categories).toEqual([])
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
    expect(mounted.result.current.visible).toHaveLength(2)
  })

  it('reconciles favorite/archive toggles only from server responses and retains saved state on failure', async () => {
    vi.mocked(records.update).mockImplementation(async (_type, id, input) => {
      const source = id === FIRST_ITEM_ID ? firstRecord() : secondRecord()
      return {
        ...source,
        date: input.date ?? null,
        data: input.data,
        updatedAt: '2026-03-17T10:00:00Z',
      }
    })
    const mounted = await mountVault()
    const first = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!

    await act(async () => {
      expect(await mounted.result.current.toggleFavorite(first)).toMatchObject({ favorite: true })
    })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.favorite).toBe(true)
    expect(records.update).toHaveBeenLastCalledWith('vault_item', FIRST_ITEM_ID, {
      date: first.date,
      data: expect.objectContaining({ favorite: true, archived: false }),
    }, { care: true })

    vi.mocked(records.update).mockRejectedValueOnce(new Error('offline'))
    const favorited = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!
    await act(async () => {
      expect(await mounted.result.current.toggleArchive(favorited)).toBeNull()
    })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)).toEqual(favorited)
    expect(mounted.result.current.actionError).toBe(VAULT_ARCHIVE_ERROR)

    vi.mocked(records.update).mockImplementationOnce(async (_type, _id, input) => ({
      ...firstRecord(),
      date: input.date ?? null,
      data: input.data,
      updatedAt: '2026-03-18T10:00:00Z',
    }))
    await act(async () => {
      expect(await mounted.result.current.toggleArchive(favorited)).toMatchObject({ archived: true })
    })
    const archived = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!
    expect(archived.archived).toBe(true)

    vi.mocked(records.update).mockImplementationOnce(async (_type, _id, input) => ({
      ...firstRecord(),
      date: input.date ?? null,
      data: input.data,
      updatedAt: '2026-03-19T10:00:00Z',
    }))
    await act(async () => {
      expect(await mounted.result.current.toggleArchive(archived)).toMatchObject({ archived: false })
    })
    expect(mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)?.archived).toBe(false)
    expect(removeRecordSpy).not.toHaveBeenCalled()
  })

  it('waits for exact transactional delete success before removing the item, exclusive metadata, or URLs', async () => {
    const deletion = deferred<void>()
    removeRecordSpy.mockReturnValue(deletion.promise)
    removeFileSpy.mockResolvedValue(undefined)
    const mounted = await mountVault()

    act(() => {
      mounted.result.current.trackObjectUrl('blob:unique', UNIQUE_FILE_ID)
      mounted.result.current.trackObjectUrl('blob:shared', SHARED_FILE_ID)
    })

    const selected = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!
    let operation!: Promise<boolean>
    act(() => {
      operation = mounted.result.current.remove(selected)
    })

    expect(mounted.result.current.actionStatus).toBe('deleting')
    expect(mounted.result.current.items).toHaveLength(2)
    expect(mounted.result.current.files.has(UNIQUE_FILE_ID)).toBe(true)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled()
    expect(removeRecordSpy).toHaveBeenCalledWith(
      'vault_item',
      FIRST_ITEM_ID,
      { requireNoContent: true },
    )

    await act(async () => {
      deletion.resolve(undefined)
      expect(await operation).toBe(true)
    })

    expect(mounted.result.current.items.map(({ id }) => id)).toEqual([SECOND_ITEM_ID])
    expect(mounted.result.current.files.has(UNIQUE_FILE_ID)).toBe(false)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(mounted.result.current.files.has(OTHER_FILE_ID)).toBe(true)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:unique')
    expect(revokeObjectUrlSpy).not.toHaveBeenCalledWith('blob:shared')
    expect(removeFileSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.pendingDeleteRetry).toBeNull()
    expect(mounted.result.current.actionError).toBeNull()
    await expect(mounted.result.current.retryDelete()).resolves.toBe(false)
  })

  it('retains authoritative item, metadata, and URLs after delete failure and exposes an explicit retry', async () => {
    removeRecordSpy
      .mockRejectedValueOnce(new Error('transaction rolled back'))
      .mockResolvedValueOnce(undefined)
    const mounted = await mountVault()
    act(() => mounted.result.current.trackObjectUrl('blob:retry-exclusive', UNIQUE_FILE_ID))
    const selected = mounted.result.current.items.find(({ id }) => id === FIRST_ITEM_ID)!

    await act(async () => {
      expect(await mounted.result.current.remove(selected)).toBe(false)
    })

    expect(mounted.result.current.items).toHaveLength(2)
    expect(mounted.result.current.files.size).toBe(3)
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.actionError).toBe(VAULT_DELETE_ERROR)
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(mounted.result.current.pendingDeleteRetry).toMatchObject({ id: FIRST_ITEM_ID })

    await act(async () => {
      expect(await mounted.result.current.retryDelete()).toBe(true)
    })

    expect(removeRecordSpy).toHaveBeenCalledTimes(2)
    expect(removeRecordSpy.mock.calls).toEqual([
      ['vault_item', FIRST_ITEM_ID, { requireNoContent: true }],
      ['vault_item', FIRST_ITEM_ID, { requireNoContent: true }],
    ])
    expect(mounted.result.current.items.map(({ id }) => id)).toEqual([SECOND_ITEM_ID])
    expect(mounted.result.current.files.has(UNIQUE_FILE_ID)).toBe(false)
    expect(mounted.result.current.files.has(SHARED_FILE_ID)).toBe(true)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:retry-exclusive')
    expect(mounted.result.current.pendingDeleteRetry).toBeNull()
    expect(mounted.result.current.actionError).toBeNull()
    expect(removeFileSpy).not.toHaveBeenCalled()
  })
})
