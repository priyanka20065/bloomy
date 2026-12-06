import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api'
import { useBunnyBus } from '../bunny/reactionBus'
import { filesApi, type FileMeta } from '../filesApi'
import { records } from '../records'
import {
  buildVaultItem,
  filterAndSortVault,
  validateVaultFiles,
  VAULT_LIMITS,
  type ISODate,
  type VaultDraft,
  type VaultItem,
  type VaultItemData,
  type VaultQuery,
} from '../vault'
import type { VaultGate } from './useVaultGate'

export const VAULT_ITEMS_LOAD_ERROR = 'Unable to load vault items. Please try again.'
export const VAULT_METADATA_LOAD_ERROR = 'Unable to load vault file details. Please try again.'
export const VAULT_NO_FILES_ERROR = 'Choose at least one file for this vault item.'
export const VAULT_UPLOAD_ERROR = 'Unable to upload the selected file. Your vault item was not saved. Try again.'
export const VAULT_CREATE_ERROR = 'Unable to save the vault item. Your selected files were not linked. Try again.'
export const VAULT_CREATE_RESPONSE_ERROR = 'The vault item was saved, but its returned details could not be shown. Reload the vault and try again.'
export const VAULT_UPDATE_ERROR = 'Unable to save changes to the vault item. Your draft is still here. Try again.'
export const VAULT_UPDATE_RESPONSE_ERROR = 'The vault item was saved, but its returned details could not be shown. Reload the vault and try again.'
export const VAULT_FAVORITE_ERROR = 'Unable to update the favorite state. The last saved state is still shown. Try again.'
export const VAULT_ARCHIVE_ERROR = 'Unable to update the archive state. The last saved state is still shown. Try again.'
export const VAULT_DELETE_ERROR = 'Unable to delete the vault item. The last saved item is still shown. Try again.'
export const VAULT_ADD_FILES_ERROR = 'Unable to add the selected files. Newly uploaded files were not linked. Try again.'
export const VAULT_REMOVE_FILE_ERROR = 'Unable to remove the file from the vault item. Try again.'
export const VAULT_FILE_NOT_LINKED_ERROR = 'That file is not linked to this vault item.'
export const VAULT_PREVIEW_ERROR = 'Unable to preview this vault file. Please try again.'
export const VAULT_DOWNLOAD_ERROR = 'Unable to download this vault file. Please try again.'
export const VAULT_CLEANUP_ERROR = 'Some unlinked uploads could not be removed. Retry cleanup.'
export const VAULT_CREATE_REACTION_LINE = 'A little organizing can make things feel lighter.'

export type VaultGateIntegration = Pick<VaultGate, 'status' | 'onLock' | 'touch' | 'lock'>

export interface UseVaultOptions {
  /** A second guard in addition to the gate status. Protected requests require both checks. */
  enabled: boolean
  gate: VaultGateIntegration
}

/** Image or PDF preview state held only for the active in-memory Vault session. */
export interface VaultPreviewState {
  fileId: string
  fileName: string
  contentType: string
  objectUrl: string
}

/** Upload progress is protected Vault-session display state and is never logged or persisted. */
export interface VaultUploadProgress {
  completed: number
  total: number
  fileName: string | null
}

/** Protected status for the active operation. `name` is cleared at every session boundary. */
export interface VaultProtectedPendingDisplay {
  action: 'preflight_failed' | 'uploading' | 'upload_failed' | 'saving' | 'save_failed' | 'cleanup_retry'
  name: string | null
}

export type VaultActionStatus =
  | 'idle'
  | 'preflight'
  | 'uploading'
  | 'saving'
  | 'deleting'
  | 'previewing'
  | 'downloading'
  | 'compensating'
  | 'cleanup_retry'
  | 'failed'

/** The user-visible operation associated with actionStatus/actionError. */
export type VaultAction =
  | 'create'
  | 'update'
  | 'favorite'
  | 'archive'
  | 'delete'
  | 'add_files'
  | 'remove_file'
  | 'preview'
  | 'download'
  | 'cleanup'

/** Retryable, in-memory-only orphan cleanup work. It deliberately contains no filename. */
export interface PendingVaultCleanup {
  key: string
  fileIds: readonly string[]
  error: string
}

/**
 * Removing the final linked file is never a record update. A post-PUT file-delete failure is
 * distinguishable from a complete removal so callers cannot report complete success.
 */
export type VaultRemoveFileResult =
  | { status: 'only-file'; item: VaultItem }
  | { status: 'removed'; item: VaultItem }
  | { status: 'cleanup-pending'; item: VaultItem }

export interface UseVaultResult {
  items: VaultItem[]
  /** Records keyboard, pointer, touch, edit, or other UI activity without exposing the gate. */
  touch(): void
  /** Current case-insensitive search/filter/sort projection. */
  visible: VaultItem[]
  /** Page-local query state; it is reset at every Vault session boundary. */
  query: VaultQuery
  setQuery(query: VaultQuery): void
  updateQuery(patch: Partial<VaultQuery>): void
  resetQuery(): void
  /** Attachment metadata keyed by file id. */
  files: ReadonlyMap<string, FileMeta>
  /** Explicit alias for callers that describe the file map as metadata. */
  metadata: ReadonlyMap<string, FileMeta>

  /** Combined list state for page-level loading, errors, and retry. */
  loading: boolean
  error: string | null
  reload(): Promise<void>

  /** Independent item-list state lets a partial file-list failure retain loaded items. */
  itemsLoading: boolean
  itemsError: string | null
  reloadItems(): Promise<void>

  /** Independent metadata-list state lets a partial item-list failure retain file metadata. */
  metadataLoading: boolean
  metadataError: string | null
  reloadMetadata(): Promise<void>

  /** Protected create/cleanup state for the active in-memory Vault session. */
  preview: VaultPreviewState | null
  uploadProgress: VaultUploadProgress | null
  protectedPendingDisplay: VaultProtectedPendingDisplay | null
  /** Identifies the active or most recently failed operation without exposing its target. */
  action: VaultAction | null
  actionLoading: boolean
  actionStatus: VaultActionStatus
  actionError: string | null
  clearActionError(): void
  pendingCleanup: PendingVaultCleanup[]
  /** Last confirmed item deletion that failed and can be explicitly retried. */
  pendingDeleteRetry: VaultItem | null

  /** Uploads every selected file before creating one authoritative server record. */
  create(draft: VaultDraft, files: File[]): Promise<VaultItem | null>
  /** Saves metadata while retaining the item's existing non-empty file reference set. */
  update(item: VaultItem, draft: VaultDraft): Promise<VaultItem | null>
  /** Saves the inverse favorite state and reconciles only the authoritative response. */
  toggleFavorite(item: VaultItem): Promise<VaultItem | null>
  /** Saves the inverse archive state and reconciles only the authoritative response. */
  toggleArchive(item: VaultItem): Promise<VaultItem | null>
  /** Deletes only after the caller has obtained explicit confirmation. */
  remove(item: VaultItem): Promise<boolean>
  /** Retries the last failed confirmed item deletion, if one remains in memory. */
  retryDelete(): Promise<boolean>
  /** Uploads selected files before PUT and compensates only uploads from this attempt on failure. */
  addFiles(item: VaultItem, files: File[]): Promise<VaultItem | null>
  /** Saves a reduced non-empty file set before deleting the removed file. */
  removeFile(item: VaultItem, fileId: string): Promise<VaultRemoveFileResult | null>
  /** Retries only the file ids retained for the named failed compensation. */
  retryCleanup(key: string): Promise<boolean>

  /** Opens an image/PDF preview only after this explicit authenticated action. */
  openPreview(fileId: string): Promise<VaultPreviewState | null>
  /** Revokes the active preview URL immediately. */
  closePreview(): void
  /** Performs one authenticated download using the attachment metadata filename. */
  download(fileId: string): Promise<boolean>

  /** Clears this Vault session synchronously and invalidates every in-flight response. */
  clearSensitiveState(): void

  /** In-memory Object URL registry shared by preview, download, and session cleanup. */
  trackObjectUrl(url: string, fileId?: string): string
  revokeObjectUrl(url: string): void
}

type UnknownObject = Record<string, unknown>

const EMPTY_ITEMS: VaultItem[] = []
const EMPTY_METADATA: ReadonlyMap<string, FileMeta> = new Map()

const defaultVaultQuery = (): VaultQuery => ({
  text: '',
  categories: [],
  favorite: null,
  archived: null,
  tag: null,
  from: null,
  to: null,
  sort: 'document_newest',
})

const cloneVaultQuery = (query: VaultQuery): VaultQuery => ({
  ...query,
  categories: [...query.categories],
})

const cloneVaultItem = (item: VaultItem): VaultItem => ({
  ...item,
  fileIds: [...item.fileIds],
  ...(item.tags === undefined ? {} : { tags: [...item.tags] }),
})

const vaultFileIdentity = (fileId: string): string => fileId.toLowerCase()

const VAULT_PREVIEW_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
])

const isPreviewableVaultFile = (metadata: FileMeta): boolean =>
  VAULT_PREVIEW_CONTENT_TYPES.has(metadata.contentType)

const createBrowserObjectUrl = (blob: Blob): string => {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Object URLs are unavailable')
  }
  const url = URL.createObjectURL(blob)
  if (!url) throw new Error('Object URL creation failed')
  return url
}

const isObject = (value: unknown): value is UnknownObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asVaultItem = (value: unknown): VaultItem | null => {
  if (!isObject(value) || value.type !== 'vault_item' || !isObject(value.data)) return null

  const { id, clientId, date, createdAt, updatedAt } = value
  if (typeof id !== 'string' || id.length === 0) return null
  if (clientId !== null && typeof clientId !== 'string') return null
  if (date !== null && typeof date !== 'string') return null
  if (typeof createdAt !== 'string' || typeof updatedAt !== 'string') return null

  const built = buildVaultItem(value.data as Partial<VaultItemData>, date)
  if ('error' in built) return null

  return {
    ...built.data,
    id,
    clientId,
    date: date as ISODate | null,
    createdAt,
    updatedAt,
  }
}

const flattenVaultItems = (value: unknown): VaultItem[] => {
  if (!Array.isArray(value)) throw new TypeError('vault item list must be an array')

  const byId = new Map<string, VaultItem>()
  for (const entry of value) {
    const item = asVaultItem(entry)
    if (item !== null) byId.set(item.id, item)
  }
  return [...byId.values()]
}

const asVaultMetadata = (value: unknown): FileMeta | null => {
  if (!isObject(value)) return null

  const { id, purpose, contentType, sizeBytes, originalName, createdAt } = value
  if (typeof id !== 'string' || id.length === 0 || purpose !== 'vault') return null
  if (typeof contentType !== 'string' || contentType.length === 0) return null
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes < 0) return null
  if (typeof originalName !== 'string' || typeof createdAt !== 'string') return null

  return { id, purpose, contentType, sizeBytes, originalName, createdAt }
}

const flattenVaultMetadata = (value: unknown): ReadonlyMap<string, FileMeta> => {
  if (!Array.isArray(value)) throw new TypeError('vault metadata list must be an array')

  const byId = new Map<string, FileMeta>()
  for (const entry of value) {
    const metadata = asVaultMetadata(entry)
    if (metadata !== null) byId.set(metadata.id, metadata)
  }
  return byId
}

/** Copies only the documented record data fields, never envelope fields or unknown server data. */
const dataFromVaultItem = (
  item: VaultItem,
  fileIds: readonly string[] = item.fileIds,
): VaultItemData => {
  const data: VaultItemData = {
    title: item.title,
    category: item.category,
    favorite: item.favorite,
    archived: item.archived,
    fileIds: [...fileIds],
  }
  if (item.provider !== undefined) data.provider = item.provider
  if (item.notes !== undefined) data.notes = item.notes
  if (item.tags !== undefined) data.tags = [...item.tags]
  return data
}

const sameIdsInOrder = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((id, index) => id === right[index])

const revokeBrowserObjectUrl = (url: string): void => {
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url)
    }
  } catch {
    // Revocation is best-effort per URL. One browser failure must not block the rest of cleanup.
  }
}

/**
 * Loads protected Vault data only for an explicitly enabled, unlocked gate. The page should still
 * conditionally mount this hook inside its unlocked subtree; `enabled` and `gate.status` are a
 * defense-in-depth boundary against accidental protected requests.
 */
export function useVault({ enabled, gate }: UseVaultOptions): UseVaultResult {
  const bus = useBunnyBus()
  const allowed = enabled && gate.status === 'unlocked'

  const [items, setItems] = useState<VaultItem[]>([])
  const [query, setQueryState] = useState<VaultQuery>(defaultVaultQuery)
  const [metadata, setMetadata] = useState<ReadonlyMap<string, FileMeta>>(() => new Map())
  const [itemsLoading, setItemsLoading] = useState(false)
  const [metadataLoading, setMetadataLoading] = useState(false)
  const [itemsError, setItemsError] = useState<string | null>(null)
  const [metadataError, setMetadataError] = useState<string | null>(null)

  const [preview, setPreview] = useState<VaultPreviewState | null>(null)
  const [uploadProgress, setUploadProgress] = useState<VaultUploadProgress | null>(null)
  const [protectedPendingDisplay, setProtectedPendingDisplay] =
    useState<VaultProtectedPendingDisplay | null>(null)
  const [action, setAction] = useState<VaultAction | null>(null)
  const [actionStatus, setActionStatus] = useState<VaultActionStatus>('idle')
  const [actionError, setActionError] = useState<string | null>(null)
  const [pendingCleanup, setPendingCleanup] = useState<PendingVaultCleanup[]>([])
  const [pendingDeleteRetry, setPendingDeleteRetry] = useState<VaultItem | null>(null)

  const mountedRef = useRef(false)
  const activeRef = useRef(false)
  const sessionRef = useRef(0)
  const itemsRef = useRef<VaultItem[]>([])
  const itemsRequestRef = useRef(0)
  const metadataRequestRef = useRef(0)
  const trackedObjectUrlsRef = useRef(new Set<string>())
  const objectUrlFileIdsRef = useRef(new Map<string, string>())
  const previewRequestRef = useRef(0)
  const pendingPreviewFileIdRef = useRef<string | null>(null)
  const pendingCleanupRef = useRef(new Map<string, string[]>())
  const cleanupRetryPromisesRef = useRef(new Map<string, Promise<boolean>>())
  const pendingDeleteRetryRef = useRef<VaultItem | null>(null)
  const cleanupKeyRef = useRef(0)

  // These refs keep protected display values available to the synchronous lock cleanup path.
  const previewRef = useRef<VaultPreviewState | null>(null)
  const pendingDisplayRef = useRef<VaultProtectedPendingDisplay | null>(null)
  const progressFileNameRef = useRef<string | null>(null)

  const revokeAllObjectUrls = useCallback(() => {
    const urls = [...trackedObjectUrlsRef.current]
    trackedObjectUrlsRef.current.clear()
    objectUrlFileIdsRef.current.clear()
    for (const url of urls) revokeBrowserObjectUrl(url)
  }, [])

  const clearSensitiveState = useCallback(() => {
    activeRef.current = false
    sessionRef.current += 1
    itemsRequestRef.current += 1
    metadataRequestRef.current += 1
    previewRequestRef.current += 1
    pendingPreviewFileIdRef.current = null

    previewRef.current = null
    pendingDisplayRef.current = null
    progressFileNameRef.current = null
    itemsRef.current = []
    pendingCleanupRef.current.clear()
    cleanupRetryPromisesRef.current.clear()
    pendingDeleteRetryRef.current = null
    revokeAllObjectUrls()

    if (!mountedRef.current) return

    setItems([])
    setQueryState(defaultVaultQuery())
    setMetadata(new Map())
    setItemsLoading(false)
    setMetadataLoading(false)
    setItemsError(null)
    setMetadataError(null)
    setPreview(null)
    setUploadProgress(null)
    setProtectedPendingDisplay(null)
    setAction(null)
    setActionStatus('idle')
    setActionError(null)
    setPendingCleanup([])
    setPendingDeleteRetry(null)
  }, [revokeAllObjectUrls])

  const touch = useCallback((): void => {
    if (activeRef.current) gate.touch()
  }, [gate.touch])

  const lockOnUnauthorized = useCallback((error: unknown): boolean => {
    const unauthorized = error instanceof ApiError
      ? error.status === 401
      : isObject(error) && error.status === 401
    if (!unauthorized) return false

    // The real gate synchronously invokes clearSensitiveState through onLock before publishing
    // its locked state. Calling lock here also covers request adapters/test doubles that surface a
    // 401 without first going through the shared API session-clear path.
    gate.lock('expired')
    return true
  }, [gate.lock])

  const authoritativeItem = useCallback((candidate: VaultItem): VaultItem =>
    itemsRef.current.find(({ id }) => id === candidate.id) ?? candidate, [])

  const clearActionError = useCallback((): void => {
    if (!mountedRef.current || !activeRef.current) return
    touch()
    setActionError(null)
  }, [touch])

  const trackObjectUrl = useCallback((url: string, fileId?: string): string => {
    if (!url) return url
    if (!activeRef.current) {
      revokeBrowserObjectUrl(url)
      return url
    }
    trackedObjectUrlsRef.current.add(url)
    if (fileId !== undefined) {
      objectUrlFileIdsRef.current.set(url, vaultFileIdentity(fileId))
    }
    return url
  }, [])

  const revokeObjectUrl = useCallback((url: string): void => {
    if (!trackedObjectUrlsRef.current.delete(url)) return
    objectUrlFileIdsRef.current.delete(url)
    revokeBrowserObjectUrl(url)
  }, [])

  const revokeObjectUrlsForFiles = useCallback((fileIds: ReadonlySet<string>): void => {
    for (const [url, fileId] of [...objectUrlFileIdsRef.current]) {
      if (fileIds.has(fileId)) revokeObjectUrl(url)
    }
  }, [revokeObjectUrl])

  const clearCurrentPreview = useCallback((fileId?: string): boolean => {
    const current = previewRef.current
    if (current === null || (fileId !== undefined && current.fileId !== fileId)) return false

    previewRef.current = null
    revokeObjectUrl(current.objectUrl)
    if (mountedRef.current) setPreview(null)
    return true
  }, [revokeObjectUrl])

  const invalidatePendingPreview = useCallback((fileId?: string): void => {
    if (fileId !== undefined && pendingPreviewFileIdRef.current !== fileId) return
    previewRequestRef.current += 1
    pendingPreviewFileIdRef.current = null
  }, [])

  const setQuery = useCallback((next: VaultQuery): void => {
    if (!activeRef.current) return
    touch()
    setQueryState(cloneVaultQuery(next))
  }, [touch])

  const updateQuery = useCallback((patch: Partial<VaultQuery>): void => {
    if (!activeRef.current) return
    touch()
    setQueryState((current) => cloneVaultQuery({
      text: patch.text ?? current.text,
      categories: patch.categories ?? current.categories,
      favorite: patch.favorite === undefined ? current.favorite : patch.favorite,
      archived: patch.archived === undefined ? current.archived : patch.archived,
      tag: patch.tag === undefined ? current.tag : patch.tag,
      from: patch.from === undefined ? current.from : patch.from,
      to: patch.to === undefined ? current.to : patch.to,
      sort: patch.sort ?? current.sort,
    }))
  }, [touch])

  const resetQuery = useCallback((): void => {
    if (!activeRef.current) return
    touch()
    setQueryState(defaultVaultQuery())
  }, [touch])

  const closePreview = useCallback((): void => {
    if (!activeRef.current) return
    touch()
    invalidatePendingPreview()
    clearCurrentPreview()
    if (mountedRef.current) {
      setAction(null)
      setActionError(null)
      setActionStatus('idle')
    }
  }, [clearCurrentPreview, invalidatePendingPreview, touch])

  const openPreview = useCallback(async (fileId: string): Promise<VaultPreviewState | null> => {
    if (!activeRef.current) return null

    const fileMetadata = metadata.get(fileId)
    const session = sessionRef.current
    const request = previewRequestRef.current + 1
    previewRequestRef.current = request
    pendingPreviewFileIdRef.current = fileId
    const canCommit = () =>
      mountedRef.current
      && activeRef.current
      && sessionRef.current === session
      && previewRequestRef.current === request

    touch()
    if (canCommit()) {
      setAction('preview')
      setActionError(null)
      setActionStatus('previewing')
    }

    if (fileMetadata === undefined || !isPreviewableVaultFile(fileMetadata)) {
      if (canCommit()) {
        setActionError(VAULT_PREVIEW_ERROR)
        setActionStatus('failed')
      }
      if (previewRequestRef.current === request) pendingPreviewFileIdRef.current = null
      return null
    }

    let objectUrl: string | null = null
    try {
      const plaintext = await filesApi.download(fileId)
      if (!canCommit()) return null

      // A previous preview remains usable while the authenticated fetch runs, but its URL is
      // revoked before a replacement URL is created.
      clearCurrentPreview()
      objectUrl = trackObjectUrl(createBrowserObjectUrl(plaintext), fileId)
      if (!canCommit() || !trackedObjectUrlsRef.current.has(objectUrl)) {
        revokeObjectUrl(objectUrl)
        objectUrl = null
        return null
      }

      const next: VaultPreviewState = {
        fileId,
        fileName: fileMetadata.originalName,
        contentType: fileMetadata.contentType,
        objectUrl,
      }
      previewRef.current = next
      setPreview(next)
      setAction(null)
      setActionError(null)
      setActionStatus('idle')
      return next
    } catch (error) {
      if (objectUrl !== null) {
        revokeObjectUrl(objectUrl)
        objectUrl = null
      }
      if (lockOnUnauthorized(error)) return null
      if (canCommit()) {
        setActionError(VAULT_PREVIEW_ERROR)
        setActionStatus('failed')
      }
      return null
    } finally {
      if (previewRequestRef.current === request) pendingPreviewFileIdRef.current = null
    }
  }, [
    clearCurrentPreview,
    lockOnUnauthorized,
    metadata,
    revokeObjectUrl,
    touch,
    trackObjectUrl,
  ])

  const download = useCallback(async (fileId: string): Promise<boolean> => {
    if (!activeRef.current) return false

    const fileMetadata = metadata.get(fileId)
    const session = sessionRef.current
    const canCommit = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    touch()
    if (canCommit()) {
      setAction('download')
      setActionError(null)
      setActionStatus('downloading')
    }

    if (fileMetadata === undefined) {
      if (canCommit()) {
        setActionError(VAULT_DOWNLOAD_ERROR)
        setActionStatus('failed')
      }
      return false
    }

    let objectUrl: string | null = null
    let anchor: HTMLAnchorElement | null = null
    try {
      const plaintext = await filesApi.download(fileId)
      if (!canCommit()) return false

      objectUrl = trackObjectUrl(createBrowserObjectUrl(plaintext), fileId)
      if (!canCommit() || !trackedObjectUrlsRef.current.has(objectUrl)) return false

      anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = fileMetadata.originalName
      anchor.rel = 'noopener'
      anchor.hidden = true
      document.body.appendChild(anchor)
      anchor.click()

      if (canCommit()) {
        setAction(null)
        setActionError(null)
        setActionStatus('idle')
      }
      return true
    } catch (error) {
      if (objectUrl !== null) {
        revokeObjectUrl(objectUrl)
        objectUrl = null
      }
      if (lockOnUnauthorized(error)) return false
      if (canCommit()) {
        setActionError(VAULT_DOWNLOAD_ERROR)
        setActionStatus('failed')
      }
      return false
    } finally {
      if (anchor !== null) {
        anchor.removeAttribute('href')
        anchor.removeAttribute('download')
        anchor.remove()
      }
      if (objectUrl !== null) revokeObjectUrl(objectUrl)
    }
  }, [lockOnUnauthorized, metadata, revokeObjectUrl, touch, trackObjectUrl])

  const reloadItems = useCallback(async (activity = true): Promise<void> => {
    if (!activeRef.current) return
    if (activity) touch()

    const session = sessionRef.current
    const request = itemsRequestRef.current + 1
    itemsRequestRef.current = request
    if (mountedRef.current) {
      setItemsLoading(true)
      setItemsError(null)
    }

    const canCommit = () =>
      mountedRef.current
      && activeRef.current
      && sessionRef.current === session
      && itemsRequestRef.current === request

    try {
      const response: unknown = await records.list<VaultItemData>('vault_item')
      const next = flattenVaultItems(response)
      if (!canCommit()) return
      itemsRef.current = next
      setItems(next)
      setItemsError(null)
    } catch (error) {
      if (!lockOnUnauthorized(error) && canCommit()) setItemsError(VAULT_ITEMS_LOAD_ERROR)
    } finally {
      if (canCommit()) setItemsLoading(false)
    }
  }, [lockOnUnauthorized, touch])

  const reloadMetadata = useCallback(async (activity = true): Promise<void> => {
    if (!activeRef.current) return
    if (activity) touch()

    const session = sessionRef.current
    const request = metadataRequestRef.current + 1
    metadataRequestRef.current = request
    if (mountedRef.current) {
      setMetadataLoading(true)
      setMetadataError(null)
    }

    const canCommit = () =>
      mountedRef.current
      && activeRef.current
      && sessionRef.current === session
      && metadataRequestRef.current === request

    try {
      const response: unknown = await filesApi.list('vault')
      const next = flattenVaultMetadata(response)
      if (!canCommit()) return
      setMetadata(next)
      setMetadataError(null)
    } catch (error) {
      if (!lockOnUnauthorized(error) && canCommit()) setMetadataError(VAULT_METADATA_LOAD_ERROR)
    } finally {
      if (canCommit()) setMetadataLoading(false)
    }
  }, [lockOnUnauthorized, touch])

  const reload = useCallback(async (): Promise<void> => {
    if (!activeRef.current) return
    touch()
    await Promise.all([reloadItems(false), reloadMetadata(false)])
  }, [reloadItems, reloadMetadata, touch])

  const publishProtectedOperation = useCallback((
    display: VaultProtectedPendingDisplay | null,
    progress: VaultUploadProgress | null,
  ): void => {
    pendingDisplayRef.current = display
    progressFileNameRef.current = progress?.fileName ?? null
    if (!mountedRef.current) return
    setProtectedPendingDisplay(display)
    setUploadProgress(progress)
  }, [])

  const publishPendingCleanup = useCallback((): void => {
    if (!mountedRef.current || !activeRef.current) return
    setPendingCleanup([...pendingCleanupRef.current.entries()].map(([key, fileIds]) => ({
      key,
      fileIds: [...fileIds],
      error: VAULT_CLEANUP_ERROR,
    })))
  }, [])

  const reconcileSavedItem = useCallback((saved: VaultItem, replacedId = saved.id): void => {
    setItems((current) => {
      const withoutReplaced = current.filter(({ id }) => id !== replacedId && id !== saved.id)
      const previousIndex = current.findIndex(({ id }) => id === replacedId || id === saved.id)
      const next = previousIndex < 0
        ? [saved, ...withoutReplaced]
        : (() => {
            withoutReplaced.splice(Math.min(previousIndex, withoutReplaced.length), 0, saved)
            return withoutReplaced
          })()
      itemsRef.current = next
      return next
    })
  }, [])

  const reconcileUploadedMetadata = useCallback((uploaded: readonly FileMeta[]): void => {
    setMetadata((current) => {
      const next = new Map(current)
      for (const entry of uploaded) next.set(entry.id, entry)
      return next
    })
  }, [])

  const reconcileCleanedFiles = useCallback((fileIds: readonly string[]): void => {
    const linkedIds = new Set(
      itemsRef.current.flatMap((item) => item.fileIds.map(vaultFileIdentity)),
    )
    const removableIds = new Set(
      fileIds
        .map(vaultFileIdentity)
        .filter((fileId) => !linkedIds.has(fileId)),
    )
    if (removableIds.size === 0) return

    const pendingPreview = pendingPreviewFileIdRef.current
    if (pendingPreview !== null && removableIds.has(vaultFileIdentity(pendingPreview))) {
      invalidatePendingPreview()
    }
    const currentPreview = previewRef.current
    if (currentPreview !== null && removableIds.has(vaultFileIdentity(currentPreview.fileId))) {
      clearCurrentPreview()
    }
    revokeObjectUrlsForFiles(removableIds)

    setMetadata((current) => {
      const next = new Map(current)
      for (const fileId of current.keys()) {
        if (removableIds.has(vaultFileIdentity(fileId))) next.delete(fileId)
      }
      return next.size === current.size ? current : next
    })
  }, [clearCurrentPreview, invalidatePendingPreview, revokeObjectUrlsForFiles])

  const rememberPendingCleanup = useCallback((
    fileIds: readonly string[],
    session: number,
  ): string | null => {
    const requestedIds = [...new Set(fileIds)]
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session
    if (requestedIds.length === 0 || !canPublish()) return null

    const alreadyPending = new Set<string>()
    let existingKey: string | null = null
    for (const [key, ids] of pendingCleanupRef.current) {
      for (const id of ids) alreadyPending.add(id)
      if (existingKey === null && ids.some((id) => requestedIds.includes(id))) existingKey = key
    }
    const uniqueIds = requestedIds.filter((id) => !alreadyPending.has(id))
    if (uniqueIds.length === 0) return existingKey

    const key = `vault-cleanup-${++cleanupKeyRef.current}`
    pendingCleanupRef.current.set(key, uniqueIds)
    publishPendingCleanup()
    return key
  }, [publishPendingCleanup])

  const compensateUploads = useCallback(async (
    fileIds: readonly string[],
    session: number,
  ): Promise<string[]> => {
    const uniqueIds = [...new Set(fileIds)]
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    if (uniqueIds.length === 0) return []
    if (canPublish()) setActionStatus('compensating')

    const failed: string[] = []
    for (const fileId of uniqueIds) {
      try {
        await filesApi.remove(fileId)
      } catch (error) {
        if (lockOnUnauthorized(error)) return uniqueIds
        failed.push(fileId)
      }
    }

    if (failed.length > 0) rememberPendingCleanup(failed, session)
    return failed
  }, [lockOnUnauthorized, rememberPendingCleanup])

  const retryCleanup = useCallback((key: string): Promise<boolean> => {
    if (!activeRef.current) return Promise.resolve(false)
    touch()

    const inFlight = cleanupRetryPromisesRef.current.get(key)
    if (inFlight !== undefined) return inFlight

    const existing = pendingCleanupRef.current.get(key)
    if (!existing) return Promise.resolve(false)

    const session = sessionRef.current
    const operation = (async (): Promise<boolean> => {
      const canPublish = () =>
        mountedRef.current && activeRef.current && sessionRef.current === session

      if (canPublish()) {
        setAction('cleanup')
        setActionError(null)
        setActionStatus('cleanup_retry')
        publishProtectedOperation({ action: 'cleanup_retry', name: null }, null)
      }

      const failed: string[] = []
      const cleaned: string[] = []
      for (const fileId of [...existing]) {
        try {
          await filesApi.remove(fileId)
          cleaned.push(fileId)
        } catch (error) {
          if (lockOnUnauthorized(error)) return false
          failed.push(fileId)
        }
      }

      if (!canPublish()) return false
      reconcileCleanedFiles(cleaned)
      if (failed.length > 0) {
        pendingCleanupRef.current.set(key, failed)
        publishPendingCleanup()
        setActionError(VAULT_CLEANUP_ERROR)
        setActionStatus('failed')
        return false
      }

      pendingCleanupRef.current.delete(key)
      publishPendingCleanup()
      publishProtectedOperation(null, null)
      setAction(null)
      setActionError(null)
      setActionStatus('idle')
      return true
    })()

    cleanupRetryPromisesRef.current.set(key, operation)
    void operation.finally(() => {
      if (cleanupRetryPromisesRef.current.get(key) === operation) {
        cleanupRetryPromisesRef.current.delete(key)
      }
    })
    return operation
  }, [
    lockOnUnauthorized,
    publishPendingCleanup,
    publishProtectedOperation,
    reconcileCleanedFiles,
    touch,
  ])

  const create = useCallback(async (draft: VaultDraft, files: File[]): Promise<VaultItem | null> => {
    if (!activeRef.current) return null

    const session = sessionRef.current
    const selectedFiles = [...files]
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    touch()
    if (canPublish()) {
      setAction('create')
      setActionError(null)
      setActionStatus('preflight')
      publishProtectedOperation(null, null)
    }

    if (selectedFiles.length === 0) {
      if (canPublish()) {
        setActionError(VAULT_NO_FILES_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'preflight_failed', name: null }, null)
      }
      return null
    }

    const preflight = validateVaultFiles(selectedFiles, VAULT_LIMITS.fileIds)
    if (!preflight.ok) {
      const first = preflight.rejected[0]
      if (canPublish()) {
        setActionError(first?.error ?? VAULT_UPLOAD_ERROR)
        setActionStatus('failed')
        publishProtectedOperation(
          { action: 'preflight_failed', name: first?.file.name ?? null },
          null,
        )
      }
      return null
    }

    const uploadedMetadata: FileMeta[] = []
    const uploadedIds: string[] = []

    const failAndCompensate = async (
      error: string,
      display: VaultProtectedPendingDisplay,
      progress: VaultUploadProgress,
    ): Promise<null> => {
      if (canPublish()) {
        setActionError(error)
        setActionStatus('failed')
        publishProtectedOperation(display, progress)
      }
      await compensateUploads(uploadedIds, session)
      if (canPublish()) setActionStatus('failed')
      return null
    }

    for (let index = 0; index < selectedFiles.length; index += 1) {
      const file = selectedFiles[index]
      if (!canPublish()) {
        await compensateUploads(uploadedIds, session)
        return null
      }

      touch()
      const progress = { completed: index, total: selectedFiles.length, fileName: file.name }
      setActionStatus('uploading')
      publishProtectedOperation({ action: 'uploading', name: file.name }, progress)

      let response: unknown
      try {
        response = await filesApi.upload(file, 'vault', file.name)
      } catch (error) {
        if (lockOnUnauthorized(error)) return null
        return failAndCompensate(
          VAULT_UPLOAD_ERROR,
          { action: 'upload_failed', name: file.name },
          progress,
        )
      }

      const returnedId = isObject(response) && typeof response.id === 'string' && response.id
        ? response.id
        : null
      if (returnedId !== null) uploadedIds.push(returnedId)

      const uploaded = asVaultMetadata(response)
      if (uploaded === null) {
        return failAndCompensate(
          VAULT_UPLOAD_ERROR,
          { action: 'upload_failed', name: file.name },
          progress,
        )
      }
      if (!uploadedIds.includes(uploaded.id)) uploadedIds.push(uploaded.id)
      uploadedMetadata.push(uploaded)

      if (!canPublish()) {
        await compensateUploads(uploadedIds, session)
        return null
      }
      publishProtectedOperation(
        { action: 'uploading', name: file.name },
        { completed: index + 1, total: selectedFiles.length, fileName: file.name },
      )
    }

    // The record payload is deliberately built only after every upload has returned metadata.
    const built = buildVaultItem({
      title: draft.title,
      category: draft.category,
      provider: draft.provider,
      notes: draft.notes,
      tags: draft.tags,
      favorite: draft.favorite,
      archived: draft.archived,
      fileIds: uploadedMetadata.map(({ id }) => id),
    }, draft.documentDate)

    const completedProgress = {
      completed: selectedFiles.length,
      total: selectedFiles.length,
      fileName: null,
    }
    if ('error' in built) {
      return failAndCompensate(
        built.error,
        { action: 'save_failed', name: null },
        completedProgress,
      )
    }

    if (!canPublish()) {
      await compensateUploads(uploadedIds, session)
      return null
    }

    touch()
    setActionStatus('saving')
    publishProtectedOperation({ action: 'saving', name: null }, completedProgress)

    let response: unknown
    try {
      response = await records.create<VaultItemData>('vault_item', {
        date: draft.documentDate,
        data: built.data,
      }, { care: true })
    } catch (error) {
      if (lockOnUnauthorized(error)) return null
      return failAndCompensate(
        VAULT_CREATE_ERROR,
        { action: 'save_failed', name: null },
        completedProgress,
      )
    }

    const saved = asVaultItem(response)
    if (saved === null) {
      // The POST completed, so deleting its files could break a record that now exists server-side.
      if (canPublish()) {
        setActionError(VAULT_CREATE_RESPONSE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, completedProgress)
      }
      return null
    }
    if (!canPublish()) return null

    setItems((current) => {
      const index = current.findIndex(({ id }) => id === saved.id)
      const next = index < 0 ? [saved, ...current] : [...current]
      if (index >= 0) next[index] = saved
      itemsRef.current = next
      return next
    })
    setMetadata((current) => {
      const next = new Map(current)
      for (const uploaded of uploadedMetadata) next.set(uploaded.id, uploaded)
      return next
    })
    setAction(null)
    setActionError(null)
    setActionStatus('idle')
    publishProtectedOperation(null, null)
    bus.react('motivational', { line: VAULT_CREATE_REACTION_LINE })
    return saved
  }, [bus, compensateUploads, lockOnUnauthorized, publishProtectedOperation, touch])

  const update = useCallback(async (
    item: VaultItem,
    draft: VaultDraft,
  ): Promise<VaultItem | null> => {
    if (!activeRef.current) return null

    const session = sessionRef.current
    const savedItem = authoritativeItem(item)
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    touch()
    if (canPublish()) {
      setAction('update')
      setActionError(null)
      publishProtectedOperation(null, null)
    }

    const built = buildVaultItem({
      title: draft.title,
      category: draft.category,
      provider: draft.provider,
      notes: draft.notes,
      tags: draft.tags,
      favorite: draft.favorite,
      archived: draft.archived,
      fileIds: [...savedItem.fileIds],
    }, draft.documentDate)
    if ('error' in built) {
      if (canPublish()) {
        setActionError(built.error)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    if (canPublish()) {
      setActionStatus('saving')
      publishProtectedOperation({ action: 'saving', name: null }, null)
    }

    let response: unknown
    try {
      response = await records.update<VaultItemData>('vault_item', savedItem.id, {
        date: draft.documentDate,
        data: built.data,
      }, { care: true })
    } catch (error) {
      if (lockOnUnauthorized(error)) return null
      if (canPublish()) {
        setActionError(VAULT_UPDATE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    const saved = asVaultItem(response)
    if (saved === null || saved.id !== savedItem.id) {
      if (canPublish()) {
        setActionError(VAULT_UPDATE_RESPONSE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }
    if (!canPublish()) return null

    reconcileSavedItem(saved, savedItem.id)
    setAction(null)
    setActionError(null)
    setActionStatus('idle')
    publishProtectedOperation(null, null)
    return saved
  }, [
    authoritativeItem,
    lockOnUnauthorized,
    publishProtectedOperation,
    reconcileSavedItem,
    touch,
  ])

  const performBooleanChange = useCallback(async (
    item: VaultItem,
    field: 'favorite' | 'archived',
  ): Promise<VaultItem | null> => {
    if (!activeRef.current) return null

    const session = sessionRef.current
    const savedItem = authoritativeItem(item)
    const nextValue = !savedItem[field]
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session
    const errorMessage = field === 'favorite' ? VAULT_FAVORITE_ERROR : VAULT_ARCHIVE_ERROR
    const built = buildVaultItem({
      ...dataFromVaultItem(savedItem),
      [field]: nextValue,
    }, savedItem.date)

    touch()
    if (canPublish()) setAction(field === 'favorite' ? 'favorite' : 'archive')
    if ('error' in built) {
      if (canPublish()) {
        setActionError(built.error)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    if (canPublish()) {
      setActionError(null)
      setActionStatus('saving')
      publishProtectedOperation({ action: 'saving', name: null }, null)
    }

    let response: unknown
    try {
      response = await records.update<VaultItemData>('vault_item', savedItem.id, {
        date: savedItem.date,
        data: built.data,
      }, { care: true })
    } catch (error) {
      if (lockOnUnauthorized(error)) return null
      if (canPublish()) {
        setActionError(errorMessage)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    const saved = asVaultItem(response)
    if (saved === null || saved.id !== savedItem.id || saved[field] !== nextValue) {
      if (canPublish()) {
        setActionError(VAULT_UPDATE_RESPONSE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }
    if (!canPublish()) return null

    reconcileSavedItem(saved, savedItem.id)
    setAction(null)
    setActionError(null)
    setActionStatus('idle')
    publishProtectedOperation(null, null)
    return saved
  }, [
    authoritativeItem,
    lockOnUnauthorized,
    publishProtectedOperation,
    reconcileSavedItem,
    touch,
  ])

  const toggleFavorite = useCallback(
    (item: VaultItem) => performBooleanChange(item, 'favorite'),
    [performBooleanChange],
  )

  const toggleArchive = useCallback(
    (item: VaultItem) => performBooleanChange(item, 'archived'),
    [performBooleanChange],
  )

  const performRemove = useCallback(async (itemInput: VaultItem): Promise<boolean> => {
    if (!activeRef.current) return false

    const item = cloneVaultItem(authoritativeItem(itemInput))
    const session = sessionRef.current
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    touch()
    pendingDeleteRetryRef.current = null
    if (canPublish()) {
      setAction('delete')
      setPendingDeleteRetry(null)
      setActionError(null)
      setActionStatus('deleting')
      publishProtectedOperation(null, null)
    }

    try {
      await records.remove('vault_item', item.id, { requireNoContent: true })
    } catch (error) {
      if (lockOnUnauthorized(error)) return false
      if (canPublish()) {
        const retryItem = cloneVaultItem(
          itemsRef.current.find(({ id }) => id === item.id) ?? item,
        )
        pendingDeleteRetryRef.current = retryItem
        setPendingDeleteRetry(retryItem)
        setActionError(VAULT_DELETE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation(null, null)
      }
      return false
    }

    if (!canPublish()) return false

    const currentItems = itemsRef.current
    const deletedItem = currentItems.find(({ id }) => id === item.id) ?? item
    const remainingItems = currentItems.filter(({ id }) => id !== item.id)
    const remainingFileIds = new Set(
      remainingItems.flatMap(({ fileIds }) => fileIds.map(vaultFileIdentity)),
    )
    const unreferencedFileIds = new Set(
      deletedItem.fileIds
        .map(vaultFileIdentity)
        .filter((fileId) => !remainingFileIds.has(fileId)),
    )

    itemsRef.current = remainingItems
    setItems(remainingItems)

    const pendingPreviewFileId = pendingPreviewFileIdRef.current
    if (
      pendingPreviewFileId !== null
      && unreferencedFileIds.has(vaultFileIdentity(pendingPreviewFileId))
    ) {
      invalidatePendingPreview()
    }
    const currentPreview = previewRef.current
    if (
      currentPreview !== null
      && unreferencedFileIds.has(vaultFileIdentity(currentPreview.fileId))
    ) {
      clearCurrentPreview()
    }
    revokeObjectUrlsForFiles(unreferencedFileIds)

    setMetadata((current) => {
      const next = new Map(current)
      for (const fileId of current.keys()) {
        if (unreferencedFileIds.has(vaultFileIdentity(fileId))) next.delete(fileId)
      }
      return next.size === current.size ? current : next
    })

    pendingDeleteRetryRef.current = null
    setPendingDeleteRetry(null)
    setAction(null)
    setActionError(null)
    setActionStatus('idle')
    publishProtectedOperation(null, null)
    return true
  }, [
    authoritativeItem,
    clearCurrentPreview,
    invalidatePendingPreview,
    lockOnUnauthorized,
    publishProtectedOperation,
    revokeObjectUrlsForFiles,
    touch,
  ])

  // Confirmation belongs to the caller's dialog; invoking this method means it was confirmed.
  const remove = useCallback(
    (item: VaultItem) => performRemove(item),
    [performRemove],
  )

  const retryDelete = useCallback((): Promise<boolean> => {
    if (!activeRef.current) return Promise.resolve(false)
    const item = pendingDeleteRetryRef.current
    if (item !== null) return performRemove(item)

    touch()
    return Promise.resolve(false)
  }, [performRemove, touch])

  const addFiles = useCallback(async (
    item: VaultItem,
    files: File[],
  ): Promise<VaultItem | null> => {
    if (!activeRef.current) return null

    const session = sessionRef.current
    const savedItem = authoritativeItem(item)
    const selectedFiles = [...files]
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    touch()
    if (canPublish()) {
      setAction('add_files')
      setActionError(null)
      setActionStatus('preflight')
      publishProtectedOperation(null, null)
    }

    if (selectedFiles.length === 0) {
      if (canPublish()) {
        setActionError(VAULT_NO_FILES_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'preflight_failed', name: null }, null)
      }
      return null
    }

    const preflight = validateVaultFiles(
      selectedFiles,
      VAULT_LIMITS.fileIds - savedItem.fileIds.length,
    )
    if (!preflight.ok) {
      const first = preflight.rejected[0]
      if (canPublish()) {
        setActionError(first?.error ?? VAULT_UPLOAD_ERROR)
        setActionStatus('failed')
        publishProtectedOperation(
          { action: 'preflight_failed', name: first?.file.name ?? null },
          null,
        )
      }
      return null
    }

    const uploadedMetadata: FileMeta[] = []
    const uploadedIds: string[] = []
    const completedProgress: VaultUploadProgress = {
      completed: selectedFiles.length,
      total: selectedFiles.length,
      fileName: null,
    }

    const failAndCompensate = async (
      error: string,
      display: VaultProtectedPendingDisplay,
      progress: VaultUploadProgress,
    ): Promise<null> => {
      if (canPublish()) {
        setActionError(error)
        setActionStatus('failed')
        publishProtectedOperation(display, progress)
      }
      await compensateUploads(uploadedIds, session)
      if (canPublish()) setActionStatus('failed')
      return null
    }

    for (let index = 0; index < selectedFiles.length; index += 1) {
      const file = selectedFiles[index]
      if (!canPublish()) {
        await compensateUploads(uploadedIds, session)
        return null
      }

      touch()
      const progress = { completed: index, total: selectedFiles.length, fileName: file.name }
      setActionStatus('uploading')
      publishProtectedOperation({ action: 'uploading', name: file.name }, progress)

      let response: unknown
      try {
        response = await filesApi.upload(file, 'vault', file.name)
      } catch (error) {
        if (lockOnUnauthorized(error)) return null
        return failAndCompensate(
          VAULT_UPLOAD_ERROR,
          { action: 'upload_failed', name: file.name },
          progress,
        )
      }

      const returnedId = isObject(response) && typeof response.id === 'string' && response.id
        ? response.id
        : null
      if (returnedId !== null) uploadedIds.push(returnedId)

      const uploaded = asVaultMetadata(response)
      if (uploaded === null) {
        return failAndCompensate(
          VAULT_UPLOAD_ERROR,
          { action: 'upload_failed', name: file.name },
          progress,
        )
      }
      if (!uploadedIds.includes(uploaded.id)) uploadedIds.push(uploaded.id)
      uploadedMetadata.push(uploaded)

      if (!canPublish()) {
        await compensateUploads(uploadedIds, session)
        return null
      }
      publishProtectedOperation(
        { action: 'uploading', name: file.name },
        { completed: index + 1, total: selectedFiles.length, fileName: file.name },
      )
    }

    const expectedFileIds = [...savedItem.fileIds, ...uploadedMetadata.map(({ id }) => id)]
    const built = buildVaultItem(dataFromVaultItem(savedItem, expectedFileIds), savedItem.date)
    if ('error' in built) {
      return failAndCompensate(
        built.error,
        { action: 'save_failed', name: null },
        completedProgress,
      )
    }

    if (!canPublish()) {
      await compensateUploads(uploadedIds, session)
      return null
    }

    touch()
    setActionStatus('saving')
    publishProtectedOperation({ action: 'saving', name: null }, completedProgress)

    let response: unknown
    try {
      response = await records.update<VaultItemData>('vault_item', savedItem.id, {
        date: savedItem.date,
        data: built.data,
      }, { care: true })
    } catch (error) {
      if (lockOnUnauthorized(error)) return null
      return failAndCompensate(
        VAULT_ADD_FILES_ERROR,
        { action: 'save_failed', name: null },
        completedProgress,
      )
    }

    const saved = asVaultItem(response)
    if (
      saved === null
      || saved.id !== savedItem.id
      || !sameIdsInOrder(saved.fileIds, expectedFileIds)
    ) {
      // The PUT may have committed. Compensating here could delete files now linked server-side.
      if (canPublish()) {
        setActionError(VAULT_UPDATE_RESPONSE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, completedProgress)
      }
      return null
    }
    if (!canPublish()) return null

    reconcileSavedItem(saved, savedItem.id)
    reconcileUploadedMetadata(uploadedMetadata)
    setAction(null)
    setActionError(null)
    setActionStatus('idle')
    publishProtectedOperation(null, null)
    return saved
  }, [
    authoritativeItem,
    compensateUploads,
    lockOnUnauthorized,
    publishProtectedOperation,
    reconcileSavedItem,
    reconcileUploadedMetadata,
    touch,
  ])

  const removeFile = useCallback(async (
    item: VaultItem,
    fileId: string,
  ): Promise<VaultRemoveFileResult | null> => {
    if (!activeRef.current) return null

    const session = sessionRef.current
    const savedItem = authoritativeItem(item)
    const canPublish = () =>
      mountedRef.current && activeRef.current && sessionRef.current === session

    touch()
    if (canPublish()) setAction('remove_file')
    if (!savedItem.fileIds.includes(fileId)) {
      if (canPublish()) {
        setActionError(VAULT_FILE_NOT_LINKED_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    if (savedItem.fileIds.length === 1) {
      if (canPublish()) {
        setAction(null)
        setActionError(null)
        setActionStatus('idle')
        publishProtectedOperation(null, null)
      }
      return { status: 'only-file', item: savedItem }
    }

    const reducedFileIds = savedItem.fileIds.filter((id) => id !== fileId)
    const built = buildVaultItem(
      dataFromVaultItem(savedItem, reducedFileIds),
      savedItem.date,
    )
    if ('error' in built) {
      if (canPublish()) {
        setActionError(built.error)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    if (canPublish()) {
      setActionError(null)
      setActionStatus('saving')
      publishProtectedOperation({ action: 'saving', name: null }, null)
    }

    let response: unknown
    try {
      response = await records.update<VaultItemData>('vault_item', savedItem.id, {
        date: savedItem.date,
        data: built.data,
      }, { care: true })
    } catch (error) {
      if (lockOnUnauthorized(error)) return null
      if (canPublish()) {
        setActionError(VAULT_REMOVE_FILE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    const saved = asVaultItem(response)
    if (
      saved === null
      || saved.id !== savedItem.id
      || !sameIdsInOrder(saved.fileIds, reducedFileIds)
    ) {
      if (canPublish()) {
        setActionError(VAULT_UPDATE_RESPONSE_ERROR)
        setActionStatus('failed')
        publishProtectedOperation({ action: 'save_failed', name: null }, null)
      }
      return null
    }

    // The reduced non-empty server record is authoritative before any file deletion is attempted.
    if (canPublish()) {
      invalidatePendingPreview(fileId)
      clearCurrentPreview(fileId)
      reconcileSavedItem(saved, savedItem.id)
    }

    try {
      if (canPublish()) touch()
      await filesApi.remove(fileId)
    } catch (error) {
      if (lockOnUnauthorized(error)) return null
      rememberPendingCleanup([fileId], session)
      if (!canPublish()) return null
      setAction('cleanup')
      setActionError(VAULT_CLEANUP_ERROR)
      setActionStatus('failed')
      publishProtectedOperation({ action: 'cleanup_retry', name: null }, null)
      return { status: 'cleanup-pending', item: saved }
    }

    if (!canPublish()) return null
    setMetadata((current) => {
      if (!current.has(fileId)) return current
      const next = new Map(current)
      next.delete(fileId)
      return next
    })
    setAction(null)
    setActionError(null)
    setActionStatus('idle')
    publishProtectedOperation(null, null)
    return { status: 'removed', item: saved }
  }, [
    authoritativeItem,
    clearCurrentPreview,
    invalidatePendingPreview,
    lockOnUnauthorized,
    publishProtectedOperation,
    reconcileSavedItem,
    rememberPendingCleanup,
    touch,
  ])

  // Mark unmounted before cleanup so stale requests can never publish a state update.
  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearSensitiveState()
    }
  }, [clearSensitiveState])

  // The gate invokes this callback before it publishes its locked state.
  useLayoutEffect(
    () => gate.onLock(clearSensitiveState),
    [clearSensitiveState, gate.onLock],
  )

  useLayoutEffect(() => {
    if (!allowed) {
      clearSensitiveState()
      return
    }

    // Every unlock begins a new, empty Vault session. Both requests start before either settles.
    // Initial loading is not user activity; explicit reload methods touch the gate themselves.
    clearSensitiveState()
    activeRef.current = true
    void Promise.all([reloadItems(false), reloadMetadata(false)])

    return () => {
      activeRef.current = false
      sessionRef.current += 1
      itemsRequestRef.current += 1
      metadataRequestRef.current += 1
    }
  }, [allowed, clearSensitiveState, reloadItems, reloadMetadata])

  return useMemo(() => {
    const exposedItems = allowed ? items : EMPTY_ITEMS
    const exposedQuery = allowed ? query : defaultVaultQuery()
    const exposedVisibleItems = allowed
      ? filterAndSortVault(exposedItems, exposedQuery)
      : EMPTY_ITEMS
    const exposedMetadata = allowed ? metadata : EMPTY_METADATA
    const exposedItemsLoading = allowed ? itemsLoading : false
    const exposedMetadataLoading = allowed ? metadataLoading : false
    const exposedItemsError = allowed ? itemsError : null
    const exposedMetadataError = allowed ? metadataError : null
    const exposedAction = allowed ? action : null
    const exposedActionStatus = allowed ? actionStatus : 'idle'
    const exposedActionError = allowed ? actionError : null
    const exposedActionLoading = exposedActionStatus !== 'idle' && exposedActionStatus !== 'failed'

    return {
      items: exposedItems,
      touch,
      visible: exposedVisibleItems,
      query: exposedQuery,
      setQuery,
      updateQuery,
      resetQuery,
      files: exposedMetadata,
      metadata: exposedMetadata,
      loading: exposedItemsLoading || exposedMetadataLoading,
      error: exposedItemsError ?? exposedMetadataError ?? exposedActionError,
      reload,
      itemsLoading: exposedItemsLoading,
      itemsError: exposedItemsError,
      reloadItems,
      metadataLoading: exposedMetadataLoading,
      metadataError: exposedMetadataError,
      reloadMetadata,
      preview: allowed ? preview : null,
      uploadProgress: allowed ? uploadProgress : null,
      protectedPendingDisplay: allowed ? protectedPendingDisplay : null,
      action: exposedAction,
      actionLoading: exposedActionLoading,
      actionStatus: exposedActionStatus,
      actionError: exposedActionError,
      clearActionError,
      pendingCleanup: allowed ? pendingCleanup : [],
      pendingDeleteRetry: allowed ? pendingDeleteRetry : null,
      create,
      update,
      toggleFavorite,
      toggleArchive,
      remove,
      retryDelete,
      addFiles,
      removeFile,
      retryCleanup,
      openPreview,
      closePreview,
      download,
      clearSensitiveState,
      trackObjectUrl,
      revokeObjectUrl,
    }
  }, [
    action,
    actionError,
    actionStatus,
    addFiles,
    allowed,
    clearActionError,
    clearSensitiveState,
    closePreview,
    create,
    download,
    items,
    itemsError,
    itemsLoading,
    metadata,
    metadataError,
    metadataLoading,
    openPreview,
    pendingCleanup,
    pendingDeleteRetry,
    preview,
    protectedPendingDisplay,
    query,
    reload,
    reloadItems,
    reloadMetadata,
    remove,
    removeFile,
    resetQuery,
    retryCleanup,
    retryDelete,
    revokeObjectUrl,
    setQuery,
    toggleArchive,
    toggleFavorite,
    touch,
    trackObjectUrl,
    update,
    updateQuery,
    uploadProgress,
  ])
}
