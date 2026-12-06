// Feature: phase-8-medical-care, Property 13: Vault file workflows preserve record-to-file integrity
// **Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.19, 11.20, 16.6, 16.9**
import { act, renderHook, waitFor } from '@testing-library/react'
import fc, { type AsyncCommand } from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultBus } from '../lib/bunny/reactionBus'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_CLEANUP_ERROR,
  type PendingVaultCleanup,
  type VaultRemoveFileResult,
} from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultDraft, VaultItem, VaultItemData } from '../lib/vault'

type VaultHook = ReturnType<typeof useVault>
type WorkflowCommand = AsyncCommand<WorkflowModel, WorkflowReal>
type FileKind = 'pdf' | 'png' | 'jpeg' | 'webp'

interface InitialConfig {
  nonce: number
  fileCounts: number[]
}

interface SelectionSpec {
  nonce: number
  kinds: FileKind[]
}

interface UploadWorkflowFailure {
  uploadFails: boolean
  uploadIndex: number
  recordWriteFails: boolean
  cleanupFailureMask: number
}

interface ApiPlan {
  uploadFailAt: number | null
  recordWriteFails: boolean
  deleteFailureMask: number
  uploadIndex: number
  deleteIndex: number
}

interface MountedVault {
  result: { readonly current: VaultHook }
  unmount(): void
}

interface WorkflowModel {
  items: VaultItem[]
  serverFileIds: Set<string>
  metadataIds: Set<string>
  pendingCleanup: Map<string, string[]>
  nextFileSerial: number
  nextItemSerial: number
  nextCleanupSerial: number
}

interface WorkflowReal {
  mounted: MountedVault | null
  backendItems: Map<string, RecordView<VaultItemData>>
  backendFiles: Map<string, FileMeta>
  events: string[]
  integrityViolations: string[]
  forbiddenSecrets: Set<string>
  consoleOutput: string[]
  initialConfig: InitialConfig
  initialConfigBytes: string
  initialHref: string
  nextFileSerial: number
  nextItemSerial: number
  plan: ApiPlan | null
}

const CREATED_AT = '2026-03-13T10:00:00.000Z'
const UPDATED_AT = '2026-03-13T10:01:00.000Z'
const DOCUMENT_DATE = '2026-03-12'

let activeReal: WorkflowReal | null = null

const fileIdFor = (serial: number): string => {
  const first = serial.toString(16).padStart(8, '0').slice(-8)
  const last = serial.toString(16).padStart(12, '0').slice(-12)
  return `${first}-0000-4000-8000-${last}`
}

const createdItemIdFor = (serial: number): string => `vault-created-${serial}`
const cleanupKeyFor = (serial: number): string => `vault-cleanup-${serial}`

const cloneItem = (item: VaultItem): VaultItem => structuredClone(item)
const cloneRecord = (record: RecordView<VaultItemData>): RecordView<VaultItemData> =>
  structuredClone(record)
const cloneMetadata = (metadata: FileMeta): FileMeta => ({ ...metadata })

const dataFromItem = (item: VaultItem): VaultItemData => {
  const data: VaultItemData = {
    title: item.title,
    category: item.category,
    favorite: item.favorite,
    archived: item.archived,
    fileIds: [...item.fileIds],
  }
  if (item.provider !== undefined) data.provider = item.provider
  if (item.notes !== undefined) data.notes = item.notes
  if (item.tags !== undefined) data.tags = [...item.tags]
  return data
}

const recordFromItem = (item: VaultItem): RecordView<VaultItemData> => ({
  id: item.id,
  type: 'vault_item',
  clientId: item.clientId,
  date: item.date,
  data: dataFromItem(item),
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
})

const itemFromRecord = (record: RecordView<VaultItemData>): VaultItem => ({
  id: record.id,
  clientId: record.clientId,
  date: record.date as VaultItem['date'],
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  ...structuredClone(record.data),
})

const metadataFor = (
  id: string,
  originalName: string,
  contentType = 'application/pdf',
): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 3,
  originalName,
  createdAt: CREATED_AT,
})

const draftFor = (nonce: number): VaultDraft => ({
  title: `Private create title ${nonce}`,
  category: nonce % 2 === 0 ? 'report' : 'lab',
  documentDate: DOCUMENT_DATE,
  provider: `Private provider ${nonce}`,
  notes: `Private note ${nonce}`,
  tags: [`private-${nonce}`],
  favorite: nonce % 3 === 0,
  archived: false,
})

const dataFromDraft = (draft: VaultDraft, fileIds: readonly string[]): VaultItemData => ({
  title: draft.title.trim(),
  category: draft.category,
  ...(draft.provider === undefined ? {} : { provider: draft.provider }),
  ...(draft.notes === undefined ? {} : { notes: draft.notes }),
  ...(draft.tags === undefined ? {} : { tags: draft.tags.map((tag) => tag.trim()) }),
  favorite: draft.favorite,
  archived: draft.archived,
  fileIds: [...fileIds],
})

const itemFromDraft = (
  serial: number,
  draft: VaultDraft,
  fileIds: readonly string[],
): VaultItem => ({
  id: createdItemIdFor(serial),
  clientId: null,
  date: draft.documentDate as VaultItem['date'],
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  ...dataFromDraft(draft, fileIds),
})

const fileDetails: Record<FileKind, { extension: string; contentType: string }> = {
  pdf: { extension: 'pdf', contentType: 'application/pdf' },
  png: { extension: 'png', contentType: 'image/png' },
  jpeg: { extension: 'jpg', contentType: 'image/jpeg' },
  webp: { extension: 'webp', contentType: 'image/webp' },
}

const selectedFiles = (spec: SelectionSpec): File[] => spec.kinds.map((kind, index) => {
  const details = fileDetails[kind]
  return new File(
    [new Uint8Array([index + 1, spec.nonce % 251, 17])],
    `selected-private-${spec.nonce}-${index}.${details.extension}`,
    { type: details.contentType },
  )
})

const initialState = (config: InitialConfig): {
  items: VaultItem[]
  metadata: FileMeta[]
  nextFileSerial: number
} => {
  const items: VaultItem[] = []
  const metadata: FileMeta[] = []
  let serial = 0

  config.fileCounts.forEach((count, itemIndex) => {
    const fileIds = Array.from({ length: count }, (_, fileIndex) => {
      const id = fileIdFor(++serial)
      metadata.push(metadataFor(
        id,
        `initial-private-${config.nonce}-${itemIndex}-${fileIndex}.pdf`,
      ))
      return id
    })
    items.push({
      id: `vault-existing-${itemIndex}`,
      clientId: null,
      date: `2026-03-${String(itemIndex + 1).padStart(2, '0')}` as VaultItem['date'],
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      title: `Initial private title ${config.nonce}-${itemIndex}`,
      category: itemIndex % 2 === 0 ? 'report' : 'scan',
      provider: `Initial private provider ${config.nonce}-${itemIndex}`,
      notes: `Initial private note ${config.nonce}-${itemIndex}`,
      tags: [`initial-${itemIndex}`],
      favorite: false,
      archived: false,
      fileIds,
    })
  })

  return { items, metadata, nextFileSerial: serial }
}

function gateController() {
  const cleanups = new Set<() => void>()
  return {
    status: 'unlocked' as const,
    touch: vi.fn(),
    lock: vi.fn(),
    onLock: vi.fn((cleanup: () => void) => {
      cleanups.add(cleanup)
      return () => {
        cleanups.delete(cleanup)
      }
    }),
  }
}

const currentReal = (): WorkflowReal => {
  if (activeReal === null) throw new Error('Vault workflow fake used without an active scenario')
  return activeReal
}

const currentPlan = (real: WorkflowReal): ApiPlan => {
  if (real.plan === null) throw new Error('Vault workflow write used without a failure plan')
  return real.plan
}

const uploadEvent = (name: string, outcome: 'ok' | 'fail', id?: string): string =>
  `upload:${name}:${outcome}${id === undefined ? '' : `:${id}`}`
const createEvent = (outcome: 'ok' | 'fail', fileIds: readonly string[]): string =>
  `record:create:${outcome}:${fileIds.join(',')}`
const updateEvent = (
  itemId: string,
  outcome: 'ok' | 'fail',
  fileIds: readonly string[],
): string => `record:update:${itemId}:${outcome}:${fileIds.join(',')}`
const deleteEvent = (fileId: string, outcome: 'ok' | 'fail'): string =>
  `file:delete:${fileId}:${outcome}`

const storageText = (storage: Storage): string => Array.from(
  { length: storage.length },
  (_, index) => {
    const key = storage.key(index) ?? ''
    return `${key}\n${storage.getItem(key) ?? ''}`
  },
).join('\n')

const sorted = (values: Iterable<string>): string[] => [...values].sort()
const sortedItems = (items: readonly VaultItem[]): VaultItem[] =>
  items.map(cloneItem).sort((left, right) => left.id.localeCompare(right.id))

function assertNoProtectedLeakage(model: WorkflowModel, real: WorkflowReal): void {
  const persistentOutput = [
    storageText(localStorage),
    storageText(sessionStorage),
    window.location.href,
    real.consoleOutput.join('\n'),
  ].join('\n')
  const cleanupOutput = JSON.stringify(real.mounted?.result.current.pendingCleanup ?? [])

  for (const secret of real.forbiddenSecrets) {
    expect(persistentOutput).not.toContain(secret)
    expect(cleanupOutput).not.toContain(secret)
  }
  expect(window.location.href).toBe(real.initialHref)
  expect(JSON.stringify(real.initialConfig)).toBe(real.initialConfigBytes)
  expect(model.items.every((item) => item.fileIds.length > 0)).toBe(true)
}

function assertInvariants(model: WorkflowModel, real: WorkflowReal): void {
  if (real.mounted === null) throw new Error('Vault workflow harness is not mounted')
  const hook = real.mounted.result.current

  expect(real.integrityViolations).toEqual([])
  expect(hook.items).toEqual(model.items)
  expect(sorted(hook.files.keys())).toEqual(sorted(model.metadataIds))
  expect(real.nextFileSerial).toBe(model.nextFileSerial)
  expect(real.nextItemSerial).toBe(model.nextItemSerial)
  expect(sorted(real.backendFiles.keys())).toEqual(sorted(model.serverFileIds))

  const backendItems = sortedItems([...real.backendItems.values()].map(itemFromRecord))
  expect(backendItems).toEqual(sortedItems(model.items))

  const expectedCleanup: PendingVaultCleanup[] = [...model.pendingCleanup.entries()].map(
    ([key, fileIds]) => ({ key, fileIds: [...fileIds], error: VAULT_CLEANUP_ERROR }),
  )
  expect(hook.pendingCleanup).toEqual(expectedCleanup)

  const linkedIds = new Set(model.items.flatMap(({ fileIds }) => fileIds))
  for (const linkedId of linkedIds) {
    expect(model.serverFileIds.has(linkedId)).toBe(true)
    expect(model.metadataIds.has(linkedId)).toBe(true)
  }

  const pendingIds = [...model.pendingCleanup.values()].flat()
  expect(new Set(pendingIds).size).toBe(pendingIds.length)
  for (const pendingId of pendingIds) {
    expect(model.serverFileIds.has(pendingId)).toBe(true)
    expect(linkedIds.has(pendingId)).toBe(false)
  }
  const unlinkedServerIds = [...model.serverFileIds].filter((id) => !linkedIds.has(id))
  expect(sorted(unlinkedServerIds)).toEqual(sorted(pendingIds))

  assertNoProtectedLeakage(model, real)
}

function rememberSecrets(real: WorkflowReal, values: readonly (string | undefined)[]): void {
  for (const value of values) {
    if (value !== undefined && value.length > 0) real.forbiddenSecrets.add(value)
  }
}

function sourceFileSnapshot(files: readonly File[]): Array<{
  reference: File
  name: string
  type: string
  size: number
  lastModified: number
}> {
  return files.map((file) => ({
    reference: file,
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
  }))
}

function expectFilesUnchanged(files: readonly File[], before: ReturnType<typeof sourceFileSnapshot>): void {
  expect(files).toHaveLength(before.length)
  before.forEach((snapshot, index) => {
    const current = files[index]
    expect(current).toBe(snapshot.reference)
    expect(current).toMatchObject({
      name: snapshot.name,
      type: snapshot.type,
      size: snapshot.size,
      lastModified: snapshot.lastModified,
    })
  })
}

function applyUploads(
  model: WorkflowModel,
  files: readonly File[],
  failAt: number | null,
  expectedEvents: string[],
): { uploadedIds: string[]; failed: boolean } {
  const uploadedIds: string[] = []
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]!
    if (failAt === index) {
      expectedEvents.push(uploadEvent(file.name, 'fail'))
      return { uploadedIds, failed: true }
    }
    const id = fileIdFor(++model.nextFileSerial)
    model.serverFileIds.add(id)
    uploadedIds.push(id)
    expectedEvents.push(uploadEvent(file.name, 'ok', id))
  }
  return { uploadedIds, failed: false }
}

function rememberModelCleanup(model: WorkflowModel, fileIds: readonly string[]): void {
  if (fileIds.length === 0) return
  const key = cleanupKeyFor(++model.nextCleanupSerial)
  model.pendingCleanup.set(key, [...fileIds])
}

function applyCompensation(
  model: WorkflowModel,
  fileIds: readonly string[],
  failureMask: number,
  expectedEvents: string[],
): void {
  const failed: string[] = []
  fileIds.forEach((fileId, index) => {
    const fails = (failureMask & (1 << index)) !== 0
    expectedEvents.push(deleteEvent(fileId, fails ? 'fail' : 'ok'))
    if (fails) failed.push(fileId)
    else model.serverFileIds.delete(fileId)
  })
  rememberModelCleanup(model, failed)
}

function uploadFailAt(failure: UploadWorkflowFailure, fileCount: number): number | null {
  return failure.uploadFails ? failure.uploadIndex % fileCount : null
}

function planFor(
  failure: UploadWorkflowFailure,
  fileCount: number,
): ApiPlan {
  return {
    uploadFailAt: uploadFailAt(failure, fileCount),
    recordWriteFails: failure.recordWriteFails,
    deleteFailureMask: failure.cleanupFailureMask,
    uploadIndex: 0,
    deleteIndex: 0,
  }
}

class CreateCommand implements WorkflowCommand {
  constructor(
    private readonly selection: SelectionSpec,
    private readonly failure: UploadWorkflowFailure,
  ) {}

  check(): boolean {
    return true
  }

  async run(model: WorkflowModel, real: WorkflowReal): Promise<void> {
    if (real.mounted === null) throw new Error('Vault workflow harness is not mounted')
    const files = selectedFiles(this.selection)
    const fileSnapshot = sourceFileSnapshot(files)
    const draft = draftFor(this.selection.nonce)
    const draftBytes = JSON.stringify(draft)
    rememberSecrets(real, [draft.title, draft.provider, draft.notes, ...files.map(({ name }) => name)])

    const start = real.events.length
    real.plan = planFor(this.failure, files.length)
    let saved: VaultItem | null = null
    try {
      await act(async () => {
        saved = await real.mounted!.result.current.create(draft, files)
      })
    } finally {
      real.plan = null
    }

    const expectedEvents: string[] = []
    const uploads = applyUploads(
      model,
      files,
      uploadFailAt(this.failure, files.length),
      expectedEvents,
    )
    const operationFailed = uploads.failed || this.failure.recordWriteFails

    if (uploads.failed) {
      applyCompensation(model, uploads.uploadedIds, this.failure.cleanupFailureMask, expectedEvents)
    } else if (this.failure.recordWriteFails) {
      expectedEvents.push(createEvent('fail', uploads.uploadedIds))
      applyCompensation(model, uploads.uploadedIds, this.failure.cleanupFailureMask, expectedEvents)
    } else {
      expectedEvents.push(createEvent('ok', uploads.uploadedIds))
      const item = itemFromDraft(++model.nextItemSerial, draft, uploads.uploadedIds)
      model.items = [item, ...model.items]
      for (const id of uploads.uploadedIds) model.metadataIds.add(id)
    }

    expect(real.events.slice(start)).toEqual(expectedEvents)
    expect(saved === null).toBe(operationFailed)
    expect(real.mounted.result.current.actionStatus).toBe(operationFailed ? 'failed' : 'idle')
    expect(JSON.stringify(draft)).toBe(draftBytes)
    expectFilesUnchanged(files, fileSnapshot)
    assertInvariants(model, real)
  }

  toString(): string {
    return `Create(files=${this.selection.kinds.length}, uploadFail=${this.failure.uploadFails}, recordFail=${this.failure.recordWriteFails}, cleanupMask=${this.failure.cleanupFailureMask})`
  }
}

class AddFilesCommand implements WorkflowCommand {
  constructor(
    private readonly itemSelector: number,
    private readonly selection: SelectionSpec,
    private readonly failure: UploadWorkflowFailure,
  ) {}

  check(model: Readonly<WorkflowModel>): boolean {
    if (model.items.length === 0) return false
    const item = model.items[this.itemSelector % model.items.length]!
    return item.fileIds.length + this.selection.kinds.length <= 10
  }

  async run(model: WorkflowModel, real: WorkflowReal): Promise<void> {
    if (real.mounted === null) throw new Error('Vault workflow harness is not mounted')
    const modelIndex = this.itemSelector % model.items.length
    const beforeItem = model.items[modelIndex]!
    const actualItem = real.mounted.result.current.items.find(({ id }) => id === beforeItem.id)
    if (actualItem === undefined) throw new Error(`Missing hook item ${beforeItem.id}`)

    const itemBytes = JSON.stringify(actualItem)
    const files = selectedFiles(this.selection)
    const fileSnapshot = sourceFileSnapshot(files)
    rememberSecrets(real, [
      actualItem.title,
      actualItem.provider,
      actualItem.notes,
      ...files.map(({ name }) => name),
    ])

    const start = real.events.length
    real.plan = planFor(this.failure, files.length)
    let saved: VaultItem | null = null
    try {
      await act(async () => {
        saved = await real.mounted!.result.current.addFiles(actualItem, files)
      })
    } finally {
      real.plan = null
    }

    const expectedEvents: string[] = []
    const uploads = applyUploads(
      model,
      files,
      uploadFailAt(this.failure, files.length),
      expectedEvents,
    )
    const operationFailed = uploads.failed || this.failure.recordWriteFails

    if (uploads.failed) {
      applyCompensation(model, uploads.uploadedIds, this.failure.cleanupFailureMask, expectedEvents)
    } else {
      const combinedIds = [...beforeItem.fileIds, ...uploads.uploadedIds]
      if (this.failure.recordWriteFails) {
        expectedEvents.push(updateEvent(beforeItem.id, 'fail', combinedIds))
        applyCompensation(model, uploads.uploadedIds, this.failure.cleanupFailureMask, expectedEvents)
      } else {
        expectedEvents.push(updateEvent(beforeItem.id, 'ok', combinedIds))
        model.items[modelIndex] = {
          ...cloneItem(beforeItem),
          fileIds: combinedIds,
          updatedAt: UPDATED_AT,
        }
        for (const id of uploads.uploadedIds) model.metadataIds.add(id)
      }
    }

    expect(real.events.slice(start)).toEqual(expectedEvents)
    expect(saved === null).toBe(operationFailed)
    expect(real.mounted.result.current.actionStatus).toBe(operationFailed ? 'failed' : 'idle')
    expect(JSON.stringify(actualItem)).toBe(itemBytes)
    expectFilesUnchanged(files, fileSnapshot)
    assertInvariants(model, real)
  }

  toString(): string {
    return `AddFiles(item=${this.itemSelector}, files=${this.selection.kinds.length}, uploadFail=${this.failure.uploadFails}, recordFail=${this.failure.recordWriteFails}, cleanupMask=${this.failure.cleanupFailureMask})`
  }
}

class RemoveFileCommand implements WorkflowCommand {
  constructor(
    private readonly itemSelector: number,
    private readonly fileSelector: number,
    private readonly recordWriteFails: boolean,
    private readonly fileDeleteFails: boolean,
  ) {}

  check(model: Readonly<WorkflowModel>): boolean {
    return model.items.length > 0
  }

  async run(model: WorkflowModel, real: WorkflowReal): Promise<void> {
    if (real.mounted === null) throw new Error('Vault workflow harness is not mounted')
    const modelIndex = this.itemSelector % model.items.length
    const beforeItem = model.items[modelIndex]!
    const fileId = beforeItem.fileIds[this.fileSelector % beforeItem.fileIds.length]!
    const actualItem = real.mounted.result.current.items.find(({ id }) => id === beforeItem.id)
    if (actualItem === undefined) throw new Error(`Missing hook item ${beforeItem.id}`)
    const itemBytes = JSON.stringify(actualItem)
    rememberSecrets(real, [actualItem.title, actualItem.provider, actualItem.notes])

    const start = real.events.length
    real.plan = {
      uploadFailAt: null,
      recordWriteFails: this.recordWriteFails,
      deleteFailureMask: this.fileDeleteFails ? 1 : 0,
      uploadIndex: 0,
      deleteIndex: 0,
    }
    let outcome: VaultRemoveFileResult | null = null
    try {
      await act(async () => {
        outcome = await real.mounted!.result.current.removeFile(actualItem, fileId)
      })
    } finally {
      real.plan = null
    }

    const expectedEvents: string[] = []
    if (beforeItem.fileIds.length === 1) {
      expect(outcome).toEqual({ status: 'only-file', item: actualItem })
      expect(real.mounted.result.current.actionStatus).toBe('idle')
    } else {
      const reducedIds = beforeItem.fileIds.filter((id) => id !== fileId)
      if (this.recordWriteFails) {
        expectedEvents.push(updateEvent(beforeItem.id, 'fail', reducedIds))
        expect(outcome).toBeNull()
        expect(real.mounted.result.current.actionStatus).toBe('failed')
      } else {
        expectedEvents.push(updateEvent(beforeItem.id, 'ok', reducedIds))
        const saved: VaultItem = {
          ...cloneItem(beforeItem),
          fileIds: reducedIds,
          updatedAt: UPDATED_AT,
        }
        model.items[modelIndex] = saved
        expectedEvents.push(deleteEvent(fileId, this.fileDeleteFails ? 'fail' : 'ok'))

        if (this.fileDeleteFails) {
          rememberModelCleanup(model, [fileId])
          expect(outcome).toEqual({ status: 'cleanup-pending', item: saved })
          expect(real.mounted.result.current.actionStatus).toBe('failed')
        } else {
          model.serverFileIds.delete(fileId)
          model.metadataIds.delete(fileId)
          expect(outcome).toEqual({ status: 'removed', item: saved })
          expect(real.mounted.result.current.actionStatus).toBe('idle')
        }
      }
    }

    expect(real.events.slice(start)).toEqual(expectedEvents)
    expect(JSON.stringify(actualItem)).toBe(itemBytes)
    assertInvariants(model, real)
  }

  toString(): string {
    return `RemoveFile(item=${this.itemSelector}, file=${this.fileSelector}, recordFail=${this.recordWriteFails}, deleteFail=${this.fileDeleteFails})`
  }
}

class RetryCleanupCommand implements WorkflowCommand {
  constructor(
    private readonly cleanupSelector: number,
    private readonly failureMask: number,
  ) {}

  check(model: Readonly<WorkflowModel>): boolean {
    return model.pendingCleanup.size > 0
  }

  async run(model: WorkflowModel, real: WorkflowReal): Promise<void> {
    if (real.mounted === null) throw new Error('Vault workflow harness is not mounted')
    const entries = [...model.pendingCleanup.entries()]
    const [key, fileIds] = entries[this.cleanupSelector % entries.length]!
    const pendingBefore = real.mounted.result.current.pendingCleanup.find(
      (entry) => entry.key === key,
    )
    expect(pendingBefore?.fileIds).toEqual(fileIds)

    const start = real.events.length
    real.plan = {
      uploadFailAt: null,
      recordWriteFails: false,
      deleteFailureMask: this.failureMask,
      uploadIndex: 0,
      deleteIndex: 0,
    }
    let cleaned = false
    try {
      await act(async () => {
        cleaned = await real.mounted!.result.current.retryCleanup(key)
      })
    } finally {
      real.plan = null
    }

    const expectedEvents: string[] = []
    const failed: string[] = []
    fileIds.forEach((fileId, index) => {
      const fails = (this.failureMask & (1 << index)) !== 0
      expectedEvents.push(deleteEvent(fileId, fails ? 'fail' : 'ok'))
      if (fails) {
        failed.push(fileId)
        return
      }
      model.serverFileIds.delete(fileId)
      // A confirmed retry delete converges with a first-try removal: unlinked metadata is dropped.
      if (!model.items.some((item) => item.fileIds.includes(fileId))) model.metadataIds.delete(fileId)
    })
    if (failed.length === 0) model.pendingCleanup.delete(key)
    else model.pendingCleanup.set(key, failed)

    expect(real.events.slice(start)).toEqual(expectedEvents)
    expect(cleaned).toBe(failed.length === 0)
    expect(real.mounted.result.current.actionStatus).toBe(failed.length === 0 ? 'idle' : 'failed')
    assertInvariants(model, real)
  }

  toString(): string {
    return `RetryCleanup(entry=${this.cleanupSelector}, failureMask=${this.failureMask})`
  }
}

async function createScenario(config: InitialConfig): Promise<{
  model: WorkflowModel
  real: WorkflowReal
}> {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/life/private-vault')

  const seeded = initialState(config)
  const model: WorkflowModel = {
    items: seeded.items.map(cloneItem),
    serverFileIds: new Set(seeded.metadata.map(({ id }) => id)),
    metadataIds: new Set(seeded.metadata.map(({ id }) => id)),
    pendingCleanup: new Map(),
    nextFileSerial: seeded.nextFileSerial,
    nextItemSerial: 0,
    nextCleanupSerial: 0,
  }
  const real: WorkflowReal = {
    mounted: null,
    backendItems: new Map(seeded.items.map((item) => [item.id, recordFromItem(item)])),
    backendFiles: new Map(seeded.metadata.map((metadata) => [metadata.id, cloneMetadata(metadata)])),
    events: [],
    integrityViolations: [],
    forbiddenSecrets: new Set(),
    consoleOutput: [],
    initialConfig: config,
    initialConfigBytes: JSON.stringify(config),
    initialHref: window.location.href,
    nextFileSerial: seeded.nextFileSerial,
    nextItemSerial: 0,
    plan: null,
  }
  for (const item of seeded.items) {
    rememberSecrets(real, [item.title, item.provider, item.notes])
  }
  for (const metadata of seeded.metadata) rememberSecrets(real, [metadata.originalName])

  activeReal = real
  const gate = gateController()
  real.mounted = renderHook(() => useVault({ enabled: true, gate }))
  await waitFor(() => {
    expect(real.mounted!.result.current.loading).toBe(false)
    expect(real.mounted!.result.current.items).toHaveLength(config.fileCounts.length)
  })
  assertInvariants(model, real)
  return { model, real }
}

function finishScenario(model: WorkflowModel, real: WorkflowReal): void {
  assertInvariants(model, real)
  real.mounted?.unmount()
  real.mounted = null
  activeReal = null
}

const initialConfigArb: fc.Arbitrary<InitialConfig> = fc.record({
  nonce: fc.nat({ max: 1_000_000 }),
  extraFileCounts: fc.array(fc.integer({ min: 1, max: 4 }), { maxLength: 2 }),
}).map(({ nonce, extraFileCounts }) => ({
  nonce,
  // Every generated backend starts with a one-file item, so the command model covers the guard.
  fileCounts: [1, ...extraFileCounts],
}))

const selectionArb: fc.Arbitrary<SelectionSpec> = fc.record({
  nonce: fc.nat({ max: 1_000_000 }),
  kinds: fc.array(fc.constantFrom<FileKind>('pdf', 'png', 'jpeg', 'webp'), {
    minLength: 1,
    maxLength: 3,
  }),
})

const uploadWorkflowFailureArb: fc.Arbitrary<UploadWorkflowFailure> = fc.record({
  uploadFails: fc.boolean(),
  uploadIndex: fc.nat({ max: 2 }),
  recordWriteFails: fc.boolean(),
  cleanupFailureMask: fc.integer({ min: 0, max: 7 }),
})

const createCommandArb: fc.Arbitrary<WorkflowCommand> = fc.tuple(
  selectionArb,
  uploadWorkflowFailureArb,
).map(([selection, failure]) => new CreateCommand(selection, failure))

const addFilesCommandArb: fc.Arbitrary<WorkflowCommand> = fc.tuple(
  fc.nat({ max: 1_000 }),
  selectionArb,
  uploadWorkflowFailureArb,
).map(([itemSelector, selection, failure]) =>
  new AddFilesCommand(itemSelector, selection, failure))

const removeFileCommandArb: fc.Arbitrary<WorkflowCommand> = fc.record({
  itemSelector: fc.nat({ max: 1_000 }),
  fileSelector: fc.nat({ max: 1_000 }),
  recordWriteFails: fc.boolean(),
  fileDeleteFails: fc.boolean(),
}).map(({ itemSelector, fileSelector, recordWriteFails, fileDeleteFails }) =>
  new RemoveFileCommand(itemSelector, fileSelector, recordWriteFails, fileDeleteFails))

const retryCleanupCommandArb: fc.Arbitrary<WorkflowCommand> = fc.record({
  cleanupSelector: fc.nat({ max: 1_000 }),
  failureMask: fc.integer({ min: 0, max: 7 }),
}).map(({ cleanupSelector, failureMask }) =>
  new RetryCleanupCommand(cleanupSelector, failureMask))

const commandSequenceArb = fc.commands<WorkflowModel, WorkflowReal, false>([
  createCommandArb,
  addFilesCommandArb,
  removeFileCommandArb,
  retryCleanupCommandArb,
], { maxCommands: 16 })

describe('Property 13: Vault file workflows preserve record-to-file integrity', () => {
  beforeEach(() => {
    const captureConsole = (...values: unknown[]): void => {
      currentReal().consoleOutput.push(values.map((value) => String(value)).join(' '))
    }
    vi.spyOn(console, 'debug').mockImplementation(captureConsole)
    vi.spyOn(console, 'log').mockImplementation(captureConsole)
    vi.spyOn(console, 'info').mockImplementation(captureConsole)
    vi.spyOn(console, 'warn').mockImplementation(captureConsole)
    vi.spyOn(console, 'error').mockImplementation(captureConsole)

    vi.spyOn(defaultBus, 'react').mockReturnValue(1)

    vi.spyOn(records, 'list').mockImplementation((async (type: string) => {
      const real = currentReal()
      if (type !== 'vault_item') throw new Error(`Unexpected record list type: ${type}`)
      return [...real.backendItems.values()].map(cloneRecord)
    }) as unknown as typeof records.list)

    vi.spyOn(filesApi, 'list').mockImplementation(async (purpose?: string) => {
      const real = currentReal()
      if (purpose !== 'vault') throw new Error(`Unexpected file purpose: ${String(purpose)}`)
      return [...real.backendFiles.values()].map(cloneMetadata)
    })

    vi.spyOn(filesApi, 'upload').mockImplementation(async (blob, purpose, filename) => {
      const real = currentReal()
      const plan = currentPlan(real)
      const uploadIndex = plan.uploadIndex++
      if (purpose !== 'vault') real.integrityViolations.push(`upload purpose was ${purpose}`)
      if (plan.uploadFailAt === uploadIndex) {
        real.events.push(uploadEvent(filename, 'fail'))
        throw new Error('generated upload failure')
      }

      const id = fileIdFor(++real.nextFileSerial)
      const metadata = metadataFor(id, `server-${id}`, blob.type)
      real.backendFiles.set(id, metadata)
      real.events.push(uploadEvent(filename, 'ok', id))
      return cloneMetadata(metadata)
    })

    vi.spyOn(records, 'create').mockImplementation((async (
      type: string,
      input: { date?: string | null; data: VaultItemData },
      options?: { care?: boolean },
    ) => {
      const real = currentReal()
      const plan = currentPlan(real)
      const data = structuredClone(input.data)
      if (type !== 'vault_item') real.integrityViolations.push(`created type ${type}`)
      if (options?.care !== true) real.integrityViolations.push('create omitted care headers')
      for (const id of data.fileIds) {
        if (!real.backendFiles.has(id)) real.integrityViolations.push(`create referenced missing ${id}`)
      }
      if (plan.recordWriteFails) {
        real.events.push(createEvent('fail', data.fileIds))
        throw new Error('generated create failure')
      }

      real.events.push(createEvent('ok', data.fileIds))
      const serial = ++real.nextItemSerial
      const record: RecordView<VaultItemData> = {
        id: createdItemIdFor(serial),
        type: 'vault_item',
        clientId: null,
        date: input.date ?? null,
        data,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      }
      real.backendItems.set(record.id, cloneRecord(record))
      return cloneRecord(record)
    }) as unknown as typeof records.create)

    vi.spyOn(records, 'update').mockImplementation((async (
      type: string,
      id: string,
      input: { date?: string | null; data: VaultItemData },
      options?: { care?: boolean },
    ) => {
      const real = currentReal()
      const plan = currentPlan(real)
      const previous = real.backendItems.get(id)
      const data = structuredClone(input.data)
      if (type !== 'vault_item') real.integrityViolations.push(`updated type ${type}`)
      if (options?.care !== true) real.integrityViolations.push('update omitted care headers')
      if (previous === undefined) real.integrityViolations.push(`updated missing item ${id}`)
      for (const fileId of data.fileIds) {
        if (!real.backendFiles.has(fileId)) {
          real.integrityViolations.push(`update referenced missing ${fileId}`)
        }
      }
      if (plan.recordWriteFails || previous === undefined) {
        real.events.push(updateEvent(id, 'fail', data.fileIds))
        throw new Error('generated update failure')
      }

      real.events.push(updateEvent(id, 'ok', data.fileIds))
      const updated: RecordView<VaultItemData> = {
        ...previous,
        date: input.date === undefined ? previous.date : input.date,
        data,
        updatedAt: UPDATED_AT,
      }
      real.backendItems.set(id, cloneRecord(updated))
      return cloneRecord(updated)
    }) as unknown as typeof records.update)

    vi.spyOn(filesApi, 'remove').mockImplementation(async (fileId: string) => {
      const real = currentReal()
      const plan = currentPlan(real)
      const deleteIndex = plan.deleteIndex++
      const stillLinked = [...real.backendItems.values()].some(
        ({ data }) => data.fileIds.includes(fileId),
      )
      if (stillLinked) real.integrityViolations.push(`attempted to delete linked file ${fileId}`)

      const fails = (plan.deleteFailureMask & (1 << deleteIndex)) !== 0
      real.events.push(deleteEvent(fileId, fails ? 'fail' : 'ok'))
      if (fails) throw new Error('generated cleanup failure')
      real.backendFiles.delete(fileId)
    })
  })

  afterEach(() => {
    activeReal?.mounted?.unmount()
    activeReal = null
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('keeps uploads, records, compensation, removals, and cleanup retries consistent after every command', async () => {
    await fc.assert(
      fc.asyncProperty(initialConfigArb, commandSequenceArb, async (config, commands) => {
        const scenario = await createScenario(config)
        let finished = false
        try {
          await fc.asyncModelRun(() => scenario, commands)
          finishScenario(scenario.model, scenario.real)
          finished = true
        } finally {
          if (!finished) scenario.real.mounted?.unmount()
          activeReal = null
        }
      }),
      { numRuns: 100, seed: 13_110_013 },
    )
  }, 120_000)
})
