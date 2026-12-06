import { parseLocalDate } from './careTime'

/** Exact categories accepted by the `vault_item` backend contract. */
export const VAULT_CATEGORIES = [
  'report',
  'prescription',
  'scan',
  'lab',
  'vaccination',
  'insurance',
  'identity',
  'bill',
  'other',
] as const
export type VaultCategory = (typeof VAULT_CATEGORIES)[number]

/** Supported deterministic Vault projection sort modes. */
export const VAULT_SORTS = ['document_newest', 'document_oldest', 'created_newest', 'title'] as const
export type VaultSort = (typeof VAULT_SORTS)[number]

/** Builder limits shared with backend CareRules. */
export const VAULT_LIMITS = {
  title: 160,
  provider: 200,
  notes: 5_000,
  tags: 12,
  tag: 30,
  fileIds: 10,
} as const

/** Browser-visible Vault upload types. The backend still validates file content authoritatively. */
export const VAULT_SUPPORTED_FILE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const
export type VaultSupportedFileType = (typeof VAULT_SUPPORTED_FILE_TYPES)[number]

/** Per-file Vault upload limit: 10 binary mebibytes. */
export const VAULT_MAX_FILE_BYTES = 10 * 1024 * 1024

export type VaultFilePreflightCode = 'unsupported_type' | 'empty' | 'too_large' | 'no_room'
export type VaultFilePreflightResult =
  | { file: File; ok: true; code: null; error: null }
  | { file: File; ok: false; code: VaultFilePreflightCode; error: string }

export interface FilePreflight {
  ok: boolean
  results: VaultFilePreflightResult[]
  accepted: File[]
  rejected: Extract<VaultFilePreflightResult, { ok: false }>[]
}

/** Actual Vault access controls; the password gate does not replace them. */
export const VAULT_ACCESS_NOTICE =
  'A valid account JWT and authenticated ownership checks protect access to vault data.'
export const VAULT_STORAGE_NOTICE =
  'After an authenticated upload, AES-256-GCM encryption protects file bytes at rest in backend storage.'
export const VAULT_GATE_NOTICE =
  'The password gate is an on-screen privacy check. It is not encryption and does not grant additional backend access.'
export const VAULT_PRIVACY_NOTICE =
  `${VAULT_ACCESS_NOTICE} ${VAULT_STORAGE_NOTICE} ${VAULT_GATE_NOTICE}`
export const VAULT_PREFLIGHT_NOTICE =
  'Browser checks cover the selected file type, file size, and remaining item space. The backend still verifies file content, quota, ownership, and purpose during upload.'

export type ISODate = `${number}-${number}-${number}`

export interface VaultItemData extends Record<string, unknown> {
  title: string
  category: VaultCategory
  provider?: string
  notes?: string
  tags?: string[]
  favorite: boolean
  archived: boolean
  fileIds: string[]
}

export interface VaultItem extends VaultItemData {
  id: string
  date: ISODate | null
  clientId: string | null
  createdAt: string
  updatedAt: string
}

/** Editable metadata. Files are selected separately and become fileIds after upload. */
export interface VaultDraft {
  title: string
  category: VaultCategory
  documentDate: string | null
  provider?: string
  notes?: string
  tags?: string[]
  favorite: boolean
  archived: boolean
}

export interface VaultQuery {
  text: string
  categories: VaultCategory[]
  favorite: boolean | null
  archived: boolean | null
  tag: string | null
  from: ISODate | null
  to: ISODate | null
  sort: VaultSort
}

export type BuildResult<T> = { data: T } | { error: string }
export type VaultBuildResult = BuildResult<VaultItemData>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const failure = (field: string, message: string): { error: string } => ({ error: `${field} ${message}` })

/**
 * Builds only documented Vault metadata. It validates the optional envelope date but does not
 * place that date inside record data. File ownership and purpose remain backend-authoritative.
 */
export function buildVaultItem(
  input: Partial<VaultItemData>,
  documentDate: string | null,
): VaultBuildResult {
  if (documentDate != null && (typeof documentDate !== 'string' || parseLocalDate(documentDate) === null)) {
    return failure('date', 'must be an ISO date (YYYY-MM-DD)')
  }

  if (typeof input.title !== 'string') return failure('title', 'is required and must be text')
  const title = input.title.trim()
  if (!title) return failure('title', 'is required')
  if (title.length > VAULT_LIMITS.title) {
    return failure('title', `must be at most ${VAULT_LIMITS.title} characters`)
  }

  if (!(VAULT_CATEGORIES as readonly unknown[]).includes(input.category)) {
    return failure('category', `must be one of ${VAULT_CATEGORIES.join(', ')}`)
  }
  const category = input.category as VaultCategory

  let provider: string | undefined
  if (input.provider != null) {
    if (typeof input.provider !== 'string') return failure('provider', 'must be text')
    if (input.provider.length > VAULT_LIMITS.provider) {
      return failure('provider', `must be at most ${VAULT_LIMITS.provider} characters`)
    }
    if (input.provider.trim()) provider = input.provider
  }

  let notes: string | undefined
  if (input.notes != null) {
    if (typeof input.notes !== 'string') return failure('notes', 'must be text')
    if (input.notes.length > VAULT_LIMITS.notes) {
      return failure('notes', `must be at most ${VAULT_LIMITS.notes} characters`)
    }
    if (input.notes.trim()) notes = input.notes
  }

  let tags: string[] | undefined
  if (input.tags != null) {
    if (!Array.isArray(input.tags)) return failure('tags', 'must be a list')
    if (input.tags.length > VAULT_LIMITS.tags) {
      return failure('tags', `can contain at most ${VAULT_LIMITS.tags} entries`)
    }

    const cleaned: string[] = []
    const seen = new Set<string>()
    for (const raw of input.tags as unknown[]) {
      if (typeof raw !== 'string') return failure('tags', 'entries must be text')
      const tag = raw.trim()
      if (!tag || tag.length > VAULT_LIMITS.tag) {
        return failure('tags', `entries must be 1 to ${VAULT_LIMITS.tag} characters`)
      }
      if (seen.has(tag)) return failure('tags', 'must not repeat')
      seen.add(tag)
      cleaned.push(tag)
    }
    if (cleaned.length) tags = cleaned
  }

  if (typeof input.favorite !== 'boolean') return failure('favorite', 'must be true or false')
  if (typeof input.archived !== 'boolean') return failure('archived', 'must be true or false')

  if (!Array.isArray(input.fileIds) || input.fileIds.length < 1 || input.fileIds.length > VAULT_LIMITS.fileIds) {
    return failure('fileIds', `must be a list of 1 to ${VAULT_LIMITS.fileIds} UUIDs`)
  }

  const fileIds: string[] = []
  const seenFileIds = new Set<string>()
  for (const raw of input.fileIds as unknown[]) {
    if (typeof raw !== 'string' || !UUID_RE.test(raw)) return failure('fileIds', 'entries must be UUIDs')
    const identity = raw.toLowerCase()
    if (seenFileIds.has(identity)) return failure('fileIds', 'must not repeat')
    seenFileIds.add(identity)
    fileIds.push(raw)
  }

  const data: VaultItemData = { title, category, favorite: input.favorite, archived: input.archived, fileIds }
  if (provider !== undefined) data.provider = provider
  if (notes !== undefined) data.notes = notes
  if (tags !== undefined) data.tags = tags
  return { data }
}

const VAULT_FILE_ERRORS: Record<VaultFilePreflightCode, string> = {
  unsupported_type: 'Choose a JPEG, PNG, WebP, or PDF file.',
  empty: 'This file is empty. Choose another file.',
  too_large: 'Choose a file that is 10 MiB or smaller.',
  no_room: `A vault item can contain at most ${VAULT_LIMITS.fileIds} files.`,
}

type RejectedVaultFile = Extract<VaultFilePreflightResult, { ok: false }>

const rejectedVaultFile = (file: File, code: VaultFilePreflightCode): RejectedVaultFile => ({
  file,
  ok: false,
  code,
  error: VAULT_FILE_ERRORS[code],
})

/**
 * Runs advisory browser checks without reading file bytes. Passing preflight does not assert that
 * magic bytes, quota, ownership, or purpose will pass the authoritative backend validation.
 */
export function validateVaultFiles(files: readonly File[], room: number): FilePreflight {
  const available = Number.isFinite(room)
    ? Math.min(VAULT_LIMITS.fileIds, Math.max(0, Math.trunc(room)))
    : 0
  const results: VaultFilePreflightResult[] = []
  const accepted: File[] = []
  const rejected: RejectedVaultFile[] = []

  for (const file of files) {
    let invalid: RejectedVaultFile | null = null
    if (!(VAULT_SUPPORTED_FILE_TYPES as readonly string[]).includes(file.type)) {
      invalid = rejectedVaultFile(file, 'unsupported_type')
    } else if (file.size <= 0) {
      invalid = rejectedVaultFile(file, 'empty')
    } else if (file.size > VAULT_MAX_FILE_BYTES) {
      invalid = rejectedVaultFile(file, 'too_large')
    } else if (accepted.length >= available) {
      invalid = rejectedVaultFile(file, 'no_room')
    }

    if (invalid !== null) {
      results.push(invalid)
      rejected.push(invalid)
      continue
    }

    results.push({ file, ok: true, code: null, error: null })
    accepted.push(file)
  }

  return { ok: rejected.length === 0, results, accepted, rejected }
}

const normalizeVaultText = (value: string): string => value.trim().toLowerCase()

const compareIds = (left: VaultItem, right: VaultItem): number => left.id.localeCompare(right.id)

const compareCreatedNewest = (left: string, right: string): number => {
  const leftTime = Date.parse(left)
  const rightTime = Date.parse(right)
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime)) return rightTime - leftTime
  return right.localeCompare(left)
}

const compareDocumentDate = (left: VaultItem, right: VaultItem, newestFirst: boolean): number => {
  if (left.date === null) return right.date === null ? compareIds(left, right) : 1
  if (right.date === null) return -1

  const dateOrder = left.date.localeCompare(right.date)
  return (newestFirst ? -dateOrder : dateOrder) || compareIds(left, right)
}

const compareVaultItems = (left: VaultItem, right: VaultItem, sort: VaultSort): number => {
  if (sort === 'document_newest') return compareDocumentDate(left, right, true)
  if (sort === 'document_oldest') return compareDocumentDate(left, right, false)
  if (sort === 'created_newest') {
    return compareCreatedNewest(left.createdAt, right.createdAt) || compareIds(left, right)
  }

  return (
    normalizeVaultText(left.title).localeCompare(normalizeVaultText(right.title)) ||
    compareCreatedNewest(left.createdAt, right.createdAt) ||
    compareIds(left, right)
  )
}

/**
 * Applies every active Vault query predicate and returns a deterministic projection.
 * The returned array is new, while its items retain their original identities.
 */
export function filterAndSortVault(items: readonly VaultItem[], query: VaultQuery): VaultItem[] {
  const search = normalizeVaultText(query.text)

  return items
    .filter((item) => {
      if (search) {
        const searchable = [item.title, item.provider ?? '', item.notes ?? '', ...(item.tags ?? [])]
        if (!searchable.some((value) => value.toLowerCase().includes(search))) return false
      }

      if (query.categories.length > 0 && !query.categories.includes(item.category)) return false
      if (query.favorite !== null && item.favorite !== query.favorite) return false
      if (query.archived !== null && item.archived !== query.archived) return false
      if (query.tag !== null && !(item.tags ?? []).includes(query.tag)) return false

      if (query.from !== null || query.to !== null) {
        if (item.date === null) return false
        if (query.from !== null && item.date < query.from) return false
        if (query.to !== null && item.date > query.to) return false
      }

      return true
    })
    .sort((left, right) => compareVaultItems(left, right, query.sort))
}
