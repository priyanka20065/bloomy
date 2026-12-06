import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultBus } from '../lib/bunny/reactionBus'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_CREATE_ERROR,
  VAULT_CREATE_REACTION_LINE,
  VAULT_UPLOAD_ERROR,
} from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultDraft, VaultItemData } from '../lib/vault'

const EXISTING_FILE_ID = '00000000-0000-4000-8000-000000000000'
const FILE_ID_1 = '11111111-1111-4111-8111-111111111111'
const FILE_ID_2 = '22222222-2222-4222-8222-222222222222'
const FILE_ID_3 = '33333333-3333-4333-8333-333333333333'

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

const file = (name: string, type = 'application/pdf'): File =>
  new File([new Uint8Array([1, 2, 3])], name, { type })

const metadata = (
  id: string,
  originalName: string,
  contentType = 'application/pdf',
): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 3,
  originalName,
  createdAt: '2026-03-13T10:00:00Z',
})

const draft = (overrides: Partial<VaultDraft> = {}): VaultDraft => ({
  title: '  Client draft title  ',
  category: 'report',
  documentDate: '2026-03-12',
  provider: '  User-entered provider  ',
  notes: '  preserve this note  ',
  tags: [' private ', ' 2026 '],
  favorite: false,
  archived: false,
  ...overrides,
})

const record = (
  data: VaultItemData,
  overrides: Partial<RecordView<VaultItemData>> = {},
): RecordView<VaultItemData> => ({
  id: 'vault-item-server-1',
  type: 'vault_item',
  clientId: 'server-client-id',
  date: '2026-03-12',
  data,
  createdAt: '2026-03-13T10:01:00Z',
  updatedAt: '2026-03-13T10:01:00Z',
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

async function mountVault() {
  const gate = gateController()
  const mounted = renderHook(() => useVault({ enabled: true, gate }))
  await waitFor(() => expect(mounted.result.current.loading).toBe(false))
  return { ...mounted, gate }
}

function captureConsoleCalls(): unknown[][] {
  const calls: unknown[][] = []
  const capture = (...values: unknown[]) => {
    calls.push(values)
  }
  vi.spyOn(console, 'debug').mockImplementation(capture)
  vi.spyOn(console, 'log').mockImplementation(capture)
  vi.spyOn(console, 'info').mockImplementation(capture)
  vi.spyOn(console, 'warn').mockImplementation(capture)
  vi.spyOn(console, 'error').mockImplementation(capture)
  return calls
}

function expectProtectedValuesNotLogged(calls: readonly unknown[][], values: readonly string[]): void {
  const output = calls
    .flat()
    .map((value) => value instanceof Error ? `${value.name}: ${value.message}` : String(value))
    .join('\n')
  for (const value of values) expect(output).not.toContain(value)
}

function expectVaultPurpose(calls: readonly (readonly unknown[])[]): void {
  for (const call of calls) expect(call[1]).toBe('vault')
}

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue([])
  vi.spyOn(filesApi, 'list').mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useVault upload-before-create workflow', () => {
  it('uploads sequentially, reports protected progress, saves with care headers, and reconciles server responses only', async () => {
    const consoleCalls = captureConsoleCalls()
    const firstUpload = deferred<FileMeta>()
    const secondUpload = deferred<FileMeta>()
    const save = deferred<RecordView<VaultItemData>>()
    const events: string[] = []
    const uploadSpy = vi.spyOn(filesApi, 'upload')
      .mockImplementationOnce((_blob, _purpose, name) => {
        events.push(`upload:${name}`)
        return firstUpload.promise
      })
      .mockImplementationOnce((_blob, _purpose, name) => {
        events.push(`upload:${name}`)
        return secondUpload.promise
      })
    const createSpy = vi.spyOn(records, 'create').mockImplementation(() => {
      events.push('record:create')
      return save.promise
    })
    const removeSpy = vi.spyOn(filesApi, 'remove').mockResolvedValue(undefined)
    const reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
    const mounted = await mountVault()
    const first = file('private-first.pdf')
    const second = file('private-second.png', 'image/png')
    const input = draft()

    let operation!: Promise<ReturnType<typeof mounted.result.current.create> extends Promise<infer T> ? T : never>
    act(() => {
      operation = mounted.result.current.create(input, [first, second])
    })

    expect(uploadSpy).toHaveBeenCalledTimes(1)
    expect(uploadSpy).toHaveBeenNthCalledWith(1, first, 'vault', first.name)
    expect(createSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.action).toBe('create')
    expect(mounted.result.current.actionLoading).toBe(true)
    expect(mounted.result.current.actionStatus).toBe('uploading')
    expect(mounted.result.current.uploadProgress).toEqual({
      completed: 0,
      total: 2,
      fileName: first.name,
    })

    await act(async () => {
      firstUpload.resolve(metadata(FILE_ID_1, 'server-first.pdf'))
      await Promise.resolve()
    })
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(2))
    expect(uploadSpy).toHaveBeenNthCalledWith(2, second, 'vault', second.name)
    expect(createSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.uploadProgress).toEqual({
      completed: 1,
      total: 2,
      fileName: second.name,
    })

    await act(async () => {
      secondUpload.resolve(metadata(FILE_ID_2, 'server-second.png', 'image/png'))
      await Promise.resolve()
    })
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1))
    expect(events).toEqual([
      `upload:${first.name}`,
      `upload:${second.name}`,
      'record:create',
    ])
    expect(createSpy).toHaveBeenCalledWith('vault_item', {
      date: '2026-03-12',
      data: {
        title: 'Client draft title',
        category: 'report',
        provider: '  User-entered provider  ',
        notes: '  preserve this note  ',
        tags: ['private', '2026'],
        favorite: false,
        archived: false,
        fileIds: [FILE_ID_1, FILE_ID_2],
      },
    }, { care: true })
    expect(mounted.result.current.action).toBe('create')
    expect(mounted.result.current.actionLoading).toBe(true)
    expect(mounted.result.current.actionStatus).toBe('saving')
    expect(mounted.result.current.uploadProgress).toEqual({ completed: 2, total: 2, fileName: null })

    const serverData: VaultItemData = {
      title: 'Server canonical title',
      category: 'lab',
      provider: 'Server provider value',
      favorite: true,
      archived: false,
      fileIds: [FILE_ID_1, FILE_ID_2],
    }
    let saved: Awaited<typeof operation> = null
    await act(async () => {
      save.resolve(record(serverData))
      saved = await operation
    })

    expect(saved).toMatchObject({ id: 'vault-item-server-1', ...serverData })
    expect(mounted.result.current.items).toEqual([expect.objectContaining(serverData)])
    expect(mounted.result.current.items[0]?.title).not.toBe(input.title.trim())
    expect(mounted.result.current.files.get(FILE_ID_1)).toEqual(metadata(FILE_ID_1, 'server-first.pdf'))
    expect(mounted.result.current.files.get(FILE_ID_2)).toEqual(metadata(FILE_ID_2, 'server-second.png', 'image/png'))
    expect(mounted.result.current.uploadProgress).toBeNull()
    expect(mounted.result.current.protectedPendingDisplay).toBeNull()
    expect(mounted.result.current.action).toBeNull()
    expect(mounted.result.current.actionLoading).toBe(false)
    expect(mounted.result.current.actionStatus).toBe('idle')
    expect(mounted.result.current.actionError).toBeNull()
    expect(removeSpy).not.toHaveBeenCalled()
    expectVaultPurpose(uploadSpy.mock.calls)
    expect(reactSpy).toHaveBeenCalledTimes(1)
    expect(reactSpy).toHaveBeenCalledWith('motivational', { line: VAULT_CREATE_REACTION_LINE })
    expect(JSON.stringify(reactSpy.mock.calls)).not.toContain(input.title)
    expect(JSON.stringify(reactSpy.mock.calls)).not.toContain(first.name)
    expectProtectedValuesNotLogged(consoleCalls, [input.title, first.name, second.name])
    expect(mounted.gate.touch.mock.calls.length).toBeGreaterThanOrEqual(4)
  })

  it('preflights the complete selection without uploading, logging names, or mutating editor values', async () => {
    const uploadSpy = vi.spyOn(filesApi, 'upload')
    const createSpy = vi.spyOn(records, 'create')
    const removeSpy = vi.spyOn(filesApi, 'remove')
    const reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const mounted = await mountVault()
    const input = draft()
    const before = structuredClone(input)
    const rejected = file('protected-name.txt', 'text/plain')
    const accepted = file('would-have-uploaded.pdf')

    let saved = undefined as Awaited<ReturnType<typeof mounted.result.current.create>> | undefined
    await act(async () => {
      saved = await mounted.result.current.create(input, [rejected, accepted])
    })

    expect(saved).toBeNull()
    expect(input).toEqual(before)
    expect(uploadSpy).not.toHaveBeenCalled()
    expect(createSpy).not.toHaveBeenCalled()
    expect(removeSpy).not.toHaveBeenCalled()
    expect(reactSpy).not.toHaveBeenCalled()
    expect(mounted.result.current.action).toBe('create')
    expect(mounted.result.current.actionLoading).toBe(false)
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(mounted.result.current.actionError).toBe('Choose a JPEG, PNG, WebP, or PDF file.')
    expect(mounted.result.current.protectedPendingDisplay).toEqual({
      action: 'preflight_failed',
      name: rejected.name,
    })
    expect(mounted.result.current.uploadProgress).toBeNull()
    for (const spy of [logSpy, infoSpy, warnSpy, errorSpy]) expect(spy).not.toHaveBeenCalled()

    const touchesBeforeDismiss = mounted.gate.touch.mock.calls.length
    act(() => mounted.result.current.clearActionError())
    expect(mounted.result.current.actionError).toBeNull()
    expect(mounted.result.current.action).toBe('create')
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(mounted.gate.touch).toHaveBeenCalledTimes(touchesBeforeDismiss + 1)
  })

  it.each([
    { label: 'first', failAt: 0, compensated: [] },
    { label: 'second', failAt: 1, compensated: [FILE_ID_1] },
    { label: 'third', failAt: 2, compensated: [FILE_ID_1, FILE_ID_2] },
  ])('compensates exactly successful uploads when the $label upload fails', async ({ failAt, compensated }) => {
    const consoleCalls = captureConsoleCalls()
    const input = draft()
    const before = structuredClone(input)
    const selected = [file('first.pdf'), file('failed-middle.pdf'), file('last.pdf')]
    const ids = [FILE_ID_1, FILE_ID_2, FILE_ID_3]
    let uploadIndex = 0
    const uploadSpy = vi.spyOn(filesApi, 'upload').mockImplementation(async (_blob, _purpose, name) => {
      const index = uploadIndex
      uploadIndex += 1
      if (index === failAt) throw new Error(`failure mentioning ${name} stays internal`)
      return metadata(ids[index]!, `server-${index + 1}.pdf`)
    })
    const removeSpy = vi.spyOn(filesApi, 'remove').mockResolvedValue(undefined)
    const createSpy = vi.spyOn(records, 'create')
    const reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
    const mounted = await mountVault()

    let saved = undefined as Awaited<ReturnType<typeof mounted.result.current.create>> | undefined
    await act(async () => {
      saved = await mounted.result.current.create(input, selected)
    })

    expect(saved).toBeNull()
    expect(input).toEqual(before)
    expect(selected.map(({ name }) => name)).toEqual(['first.pdf', 'failed-middle.pdf', 'last.pdf'])
    expect(uploadSpy).toHaveBeenCalledTimes(failAt + 1)
    expectVaultPurpose(uploadSpy.mock.calls)
    expect(createSpy).not.toHaveBeenCalled()
    expect(removeSpy.mock.calls.map(([id]) => id)).toEqual(compensated)
    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.pendingCleanup).toEqual([])
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(mounted.result.current.actionError).toBe(VAULT_UPLOAD_ERROR)
    expect(mounted.result.current.uploadProgress).toEqual({
      completed: failAt,
      total: selected.length,
      fileName: selected[failAt]!.name,
    })
    expect(mounted.result.current.protectedPendingDisplay).toEqual({
      action: 'upload_failed',
      name: selected[failAt]!.name,
    })
    expect(reactSpy).not.toHaveBeenCalled()
    expectProtectedValuesNotLogged(consoleCalls, [input.title, ...selected.map(({ name }) => name)])
  })

  it('compensates all new uploads after record failure and retains a failed cleanup retry until it succeeds', async () => {
    const consoleCalls = captureConsoleCalls()
    const input = draft()
    const before = structuredClone(input)
    const selected = [file('create-one.pdf'), file('create-two.pdf')]
    const uploadSpy = vi.spyOn(filesApi, 'upload')
      .mockResolvedValueOnce(metadata(FILE_ID_1, 'server-one.pdf'))
      .mockResolvedValueOnce(metadata(FILE_ID_2, 'server-two.pdf'))
    const createSpy = vi.spyOn(records, 'create').mockRejectedValue(new Error('record unavailable'))
    const removeSpy = vi.spyOn(filesApi, 'remove')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('second cleanup unavailable'))
      .mockRejectedValueOnce(new Error('cleanup retry still unavailable'))
      .mockResolvedValueOnce(undefined)
    const reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
    const mounted = await mountVault()

    let saved = undefined as Awaited<ReturnType<typeof mounted.result.current.create>> | undefined
    await act(async () => {
      saved = await mounted.result.current.create(input, selected)
    })

    expect(saved).toBeNull()
    expect(input).toEqual(before)
    expect(createSpy).toHaveBeenCalledTimes(1)
    expectVaultPurpose(uploadSpy.mock.calls)
    expect(removeSpy.mock.calls.map(([id]) => id)).toEqual([FILE_ID_1, FILE_ID_2])
    expect(mounted.result.current.items).toEqual([])
    expect(mounted.result.current.files.size).toBe(0)
    expect(mounted.result.current.actionError).toBe(VAULT_CREATE_ERROR)
    expect(mounted.result.current.uploadProgress).toEqual({ completed: 2, total: 2, fileName: null })
    expect(mounted.result.current.protectedPendingDisplay).toEqual({ action: 'save_failed', name: null })
    expect(mounted.result.current.pendingCleanup).toEqual([
      {
        key: 'vault-cleanup-1',
        fileIds: [FILE_ID_2],
        error: 'Some unlinked uploads could not be removed. Retry cleanup.',
      },
    ])
    expect(reactSpy).not.toHaveBeenCalled()

    const cleanupKey = mounted.result.current.pendingCleanup[0]?.key
    expect(cleanupKey).toBeTruthy()
    let cleaned = true
    await act(async () => {
      cleaned = await mounted.result.current.retryCleanup(cleanupKey!)
    })

    expect(cleaned).toBe(false)
    expect(removeSpy.mock.calls.map(([id]) => id)).toEqual([FILE_ID_1, FILE_ID_2, FILE_ID_2])
    expect(mounted.result.current.pendingCleanup).toEqual([
      {
        key: cleanupKey,
        fileIds: [FILE_ID_2],
        error: 'Some unlinked uploads could not be removed. Retry cleanup.',
      },
    ])
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(mounted.result.current.protectedPendingDisplay).toEqual({ action: 'cleanup_retry', name: null })

    await act(async () => {
      cleaned = await mounted.result.current.retryCleanup(cleanupKey!)
    })

    expect(cleaned).toBe(true)
    expect(removeSpy.mock.calls.map(([id]) => id)).toEqual([
      FILE_ID_1,
      FILE_ID_2,
      FILE_ID_2,
      FILE_ID_2,
    ])
    expect(mounted.result.current.pendingCleanup).toEqual([])
    expect(mounted.result.current.actionStatus).toBe('idle')
    expect(mounted.result.current.protectedPendingDisplay).toBeNull()
    expect(reactSpy).not.toHaveBeenCalled()
    expectProtectedValuesNotLogged(consoleCalls, [input.title, ...selected.map(({ name }) => name)])
  })

  it('uploads all added files before PUT and compensates only new ids when the PUT fails', async () => {
    const consoleCalls = captureConsoleCalls()
    const existingData: VaultItemData = {
      title: 'Existing protected title',
      category: 'report',
      provider: 'Existing provider',
      notes: 'Existing note',
      tags: ['existing'],
      favorite: false,
      archived: false,
      fileIds: [EXISTING_FILE_ID],
    }
    const existingRecord = record(existingData, {
      id: 'vault-item-existing',
      clientId: 'existing-client-id',
      date: '2026-03-01',
    })
    vi.spyOn(records, 'list').mockImplementation(
      () => Promise.resolve([existingRecord]) as ReturnType<typeof records.list>,
    )
    vi.spyOn(filesApi, 'list').mockResolvedValue([
      metadata(EXISTING_FILE_ID, 'existing-private.pdf'),
    ])

    const events: string[] = []
    const selected = [file('new-private-one.pdf'), file('new-private-two.pdf')]
    const uploadSpy = vi.spyOn(filesApi, 'upload')
      .mockImplementationOnce(async (_blob, _purpose, name) => {
        events.push(`upload:${name}`)
        return metadata(FILE_ID_1, 'server-new-one.pdf')
      })
      .mockImplementationOnce(async (_blob, _purpose, name) => {
        events.push(`upload:${name}`)
        return metadata(FILE_ID_2, 'server-new-two.pdf')
      })
    const updateSpy = vi.spyOn(records, 'update').mockImplementation(async () => {
      events.push('record:update')
      throw new Error('PUT unavailable')
    })
    const removeSpy = vi.spyOn(filesApi, 'remove').mockImplementation(async (id) => {
      events.push(`remove:${id}`)
    })
    const reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
    const mounted = await mountVault()
    const authoritativeItem = mounted.result.current.items[0]!

    let saved = undefined as Awaited<ReturnType<typeof mounted.result.current.addFiles>> | undefined
    await act(async () => {
      saved = await mounted.result.current.addFiles(authoritativeItem, selected)
    })

    expect(saved).toBeNull()
    expect(events).toEqual([
      `upload:${selected[0]!.name}`,
      `upload:${selected[1]!.name}`,
      'record:update',
      `remove:${FILE_ID_1}`,
      `remove:${FILE_ID_2}`,
    ])
    expectVaultPurpose(uploadSpy.mock.calls)
    expect(updateSpy).toHaveBeenCalledWith('vault_item', authoritativeItem.id, {
      date: authoritativeItem.date,
      data: {
        title: existingData.title,
        category: existingData.category,
        provider: existingData.provider,
        notes: existingData.notes,
        tags: existingData.tags,
        favorite: existingData.favorite,
        archived: existingData.archived,
        fileIds: [EXISTING_FILE_ID, FILE_ID_1, FILE_ID_2],
      },
    }, { care: true })
    expect(removeSpy.mock.calls.map(([id]) => id)).toEqual([FILE_ID_1, FILE_ID_2])
    expect(removeSpy).not.toHaveBeenCalledWith(EXISTING_FILE_ID)
    expect(mounted.result.current.items).toEqual([authoritativeItem])
    expect(mounted.result.current.items[0]?.fileIds).toEqual([EXISTING_FILE_ID])
    expect([...mounted.result.current.files.keys()]).toEqual([EXISTING_FILE_ID])
    expect(mounted.result.current.pendingCleanup).toEqual([])
    expect(mounted.result.current.actionStatus).toBe('failed')
    expect(mounted.result.current.uploadProgress).toEqual({ completed: 2, total: 2, fileName: null })
    expect(mounted.result.current.protectedPendingDisplay).toEqual({ action: 'save_failed', name: null })
    expect(reactSpy).not.toHaveBeenCalled()
    expectProtectedValuesNotLogged(consoleCalls, [
      existingData.title,
      'existing-private.pdf',
      ...selected.map(({ name }) => name),
    ])
  })

  it('waits for upload metadata before building the record and compensates a local metadata-build failure', async () => {
    const consoleCalls = captureConsoleCalls()
    const input = draft({ title: '   ' })
    const before = structuredClone(input)
    const events: string[] = []
    const uploadSpy = vi.spyOn(filesApi, 'upload').mockImplementation(async () => {
      events.push('upload')
      return metadata(FILE_ID_1, 'server.pdf')
    })
    const removeSpy = vi.spyOn(filesApi, 'remove').mockImplementation(async (id) => {
      events.push(`remove:${id}`)
    })
    const createSpy = vi.spyOn(records, 'create')
    const reactSpy = vi.spyOn(defaultBus, 'react').mockReturnValue(1)
    const mounted = await mountVault()

    let saved = undefined as Awaited<ReturnType<typeof mounted.result.current.create>> | undefined
    await act(async () => {
      saved = await mounted.result.current.create(input, [file('selected.pdf')])
    })

    expect(saved).toBeNull()
    expect(input).toEqual(before)
    expect(events).toEqual(['upload', `remove:${FILE_ID_1}`])
    expectVaultPurpose(uploadSpy.mock.calls)
    expect(createSpy).not.toHaveBeenCalled()
    expect(removeSpy).toHaveBeenCalledWith(FILE_ID_1)
    expect(mounted.result.current.actionError).toContain('title')
    expect(reactSpy).not.toHaveBeenCalled()
    expectProtectedValuesNotLogged(consoleCalls, [input.title, 'selected.pdf'])
  })
})
