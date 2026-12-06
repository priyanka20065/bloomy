import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { parseLocalDate } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import type { UseVaultResult, VaultAction } from '../../lib/hooks/useVault'
import {
  VAULT_CATEGORIES,
  VAULT_LIMITS,
  VAULT_MAX_FILE_BYTES,
  VAULT_PREFLIGHT_NOTICE,
  VAULT_SUPPORTED_FILE_TYPES,
  buildVaultItem,
  validateVaultFiles,
  type VaultCategory,
  type VaultDraft,
  type VaultItem,
} from '../../lib/vault'
import { CareDialog } from '../care/CareDialog'
import { PillButton, ProgressBar } from '../ui'
import { vaultActivityHandlers } from './vaultActivity'
import { VAULT_CATEGORY_LABELS } from './vaultPresentation'

/** The useVault state and actions read by the editor. */
export type VaultEditorVault = Pick<
  UseVaultResult,
  | 'items'
  | 'files'
  | 'touch'
  | 'create'
  | 'update'
  | 'addFiles'
  | 'removeFile'
  | 'uploadProgress'
  | 'protectedPendingDisplay'
  | 'action'
  | 'actionStatus'
  | 'actionError'
  | 'clearActionError'
>

export type VaultEditorSaveMode = 'create' | 'update'

export interface VaultEditorProps {
  /** The active, unlocked Vault session returned by useVault. */
  vault: VaultEditorVault
  /** Existing item for edit mode. Omit it, or pass null, to create a new item. */
  item?: VaultItem | null
  onClose: () => void
  /** Called after a successful create or details save, just before the editor closes. */
  onSaved?: (item: VaultItem, mode: VaultEditorSaveMode) => void
  /**
   * Offered with the only-file guidance. The owner should close this editor before it opens its
   * delete confirmation.
   */
  onRequestDelete?: (item: VaultItem) => void
}

const FILE_TYPE_LABELS: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'image/webp': 'WebP image',
  'application/pdf': 'PDF document',
}

const MEBIBYTE = 1024 * 1024
const ACCEPTED_TYPES = VAULT_SUPPORTED_FILE_TYPES.join(',')
/** Lets the shared builder check details before any file exists. It is never sent. */
const PLACEHOLDER_FILE_ID = '00000000-0000-4000-8000-000000000000'

type EditorOperation = 'create' | 'update' | 'add_files' | 'remove_file'

/**
 * Hook action state is shared by the whole Vault session. The editor shows it only while the
 * hook reports an action that this editor started, so another item's failure is never shown here.
 */
const OWNED_ACTIONS: Record<EditorOperation, readonly VaultAction[]> = {
  create: ['create'],
  update: ['update'],
  add_files: ['add_files'],
  remove_file: ['remove_file', 'cleanup'],
}

const CHECKING_STATUS: Record<EditorOperation, string> = {
  create: 'Checking the selected files.',
  update: 'Saving changes.',
  add_files: 'Checking the selected files.',
  remove_file: 'Removing the file from this vault item.',
}

const SAVING_STATUS: Record<EditorOperation, string> = {
  create: 'Saving the vault item.',
  update: 'Saving changes.',
  add_files: 'Linking the uploaded files to this vault item.',
  remove_file: 'Removing the file from this vault item.',
}

/** Used only when the hook did not publish a more specific message. */
const FALLBACK_ERRORS: Record<EditorOperation, string> = {
  create: 'The vault item was not saved. Your details and selected files are still here. Try again.',
  update: 'Your changes were not saved. Your draft is still here. Try again.',
  add_files: 'The selected files were not added. They are still listed here. Try again.',
  remove_file: 'The file was not removed. Try again.',
}

const ONLY_FILE_GUIDANCE =
  'A vault item must keep at least one file. To remove this file, delete the vault item instead.'
const REMOVED_NOTICE = 'File removed from this vault item.'
const UNLINKED_NOTICE =
  'The file is no longer linked to this vault item, but its stored copy was not deleted yet.'

type FieldName = 'title' | 'category' | 'date' | 'provider' | 'notes' | 'tags' | 'files'
type FieldErrors = Partial<Record<FieldName, string>>

const FIELD_ORDER: readonly FieldName[] = ['title', 'category', 'date', 'provider', 'notes', 'tags', 'files']

const BUILDER_FIELDS: ReadonlyArray<readonly [string, FieldName]> = [
  ['title', 'title'],
  ['category', 'category'],
  ['date', 'date'],
  ['provider', 'provider'],
  ['notes', 'notes'],
  ['tags', 'tags'],
  ['fileIds', 'files'],
]

interface SelectedFile {
  key: string
  file: File
}

interface RejectedFile {
  key: string
  name: string
  error: string
}

/** The exact selection passed to one hook call, so progress indexes stay meaningful. */
interface Attempt {
  operation: EditorOperation
  entries: readonly SelectedFile[]
}

const builderErrorField = (error: string): FieldName | null =>
  BUILDER_FIELDS.find(([prefix]) => error.startsWith(prefix))?.[1] ?? null

const joinIds = (...ids: Array<string | false | null | undefined>): string | undefined => {
  const joined = ids.filter((id): id is string => typeof id === 'string' && id.length > 0).join(' ')
  return joined || undefined
}

const countFiles = (count: number): string => `${count} ${count === 1 ? 'file' : 'files'}`

const fileTypeLabel = (type: string): string => FILE_TYPE_LABELS[type] ?? 'File'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < MEBIBYTE) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / MEBIBYTE).toFixed(1)} MiB`
}

function selectionNotice(added: number, rejected: number): string {
  const parts: string[] = []
  if (added > 0) parts.push(`Selected ${countFiles(added)}.`)
  if (rejected > 0) parts.push(`${countFiles(rejected)} could not be selected.`)
  return parts.join(' ')
}

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const CONTROL = cn(
  'min-h-[52px] w-full min-w-0 rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-60',
  FOCUS_RING,
)

const TEXTAREA = `${CONTROL} resize-y py-3`

const FILE_INPUT = cn(
  'block w-full min-w-0 rounded-2xl border bg-surface-container-lowest p-2 font-body-md text-body-md text-on-surface file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-full file:border-0 file:bg-blush file:px-4 file:font-label-lg file:text-label-lg file:text-on-surface hover:file:bg-primary-fixed disabled:cursor-not-allowed disabled:opacity-60',
  FOCUS_RING,
)

const BUTTON_BASE = cn(
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-4 font-label-lg text-label-lg transition-colors disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 motion-reduce:transition-none',
  FOCUS_RING,
)

const OUTLINE_BUTTON = cn(BUTTON_BASE, 'border-[1.5px] border-primary-container text-secondary hover:bg-blush')
const PRIMARY_BUTTON = cn(
  BUTTON_BASE,
  'border border-white/60 bg-primary-container text-on-primary-container shadow-glow-sm hover:bg-primary-fixed-dim',
)
const DANGER_BUTTON = cn(BUTTON_BASE, 'bg-error text-on-error hover:opacity-90')

type FieldA11y = {
  'aria-describedby'?: string
  'aria-invalid'?: true
}

interface FieldProps {
  id: string
  label: string
  required?: boolean
  hint?: ReactNode
  error?: string
  children: (a11y: FieldA11y) => ReactNode
}

function Field({ id, label, required = false, hint, error, children }: FieldProps) {
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const hasHint = hint !== null && hint !== undefined

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
        {required && (
          <span className="ml-1 font-body-sm text-body-sm text-on-surface-variant">(required)</span>
        )}
      </label>
      {children({
        'aria-describedby': joinIds(hasHint ? hintId : null, error ? errorId : null),
        'aria-invalid': error ? true : undefined,
      })}
      {hasHint && (
        <p id={hintId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * Create/edit dialog for one Vault item. New items upload every selected file before the record
 * is saved. In edit mode, adding or removing a file is its own immediate action, and Save changes
 * saves the details only. The editor shows protected hook state (progress, failed file names, and
 * errors) only for operations it started and lists metadata only for this item's own files.
 */
export function VaultEditor({
  vault,
  item = null,
  onClose,
  onSaved,
  onRequestDelete,
}: VaultEditorProps) {
  const uid = useId()
  const formId = `${uid}-vault-form`
  const titleId = `${uid}-title`
  const categoryId = `${uid}-category`
  const dateId = `${uid}-date`
  const providerId = `${uid}-provider`
  const notesId = `${uid}-notes`
  const tagsId = `${uid}-tags`
  const tagsCountId = `${uid}-tags-count`
  const filesHeadingId = `${uid}-files-heading`
  const filesHintId = `${uid}-files-hint`
  const filesCountId = `${uid}-files-count`
  const fileInputId = `${uid}-file-input`
  const filesFullId = `${uid}-files-full`
  const filesErrorId = `${uid}-files-error`
  const rejectedId = `${uid}-rejected`
  const rejectedHeadingId = `${uid}-rejected-heading`
  const selectedHeadingId = `${uid}-selected-heading`
  const linkedHeadingId = `${uid}-linked-heading`
  const addHintId = `${uid}-add-hint`
  const confirmTextId = `${uid}-confirm-remove`
  const onlyFileGuidanceId = `${uid}-only-file`

  const itemId = item?.id ?? null
  // The hook's reconciled copy is authoritative after an add or remove inside this dialog.
  const currentItem = itemId === null ? null : vault.items.find(({ id }) => id === itemId) ?? item
  const editing = currentItem !== null

  const [title, setTitle] = useState(item?.title ?? '')
  const [category, setCategory] = useState<VaultCategory | ''>(item?.category ?? '')
  const [documentDate, setDocumentDate] = useState<string>(item?.date ?? '')
  const [provider, setProvider] = useState(item?.provider ?? '')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [tags, setTags] = useState<string[]>(() => [...(item?.tags ?? [])])
  const [tagInput, setTagInput] = useState('')
  const [selected, setSelected] = useState<SelectedFile[]>([])
  const [rejected, setRejected] = useState<RejectedFile[]>([])
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [localError, setLocalError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [running, setRunning] = useState<EditorOperation | null>(null)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [confirmingFileId, setConfirmingFileId] = useState<string | null>(null)
  const [onlyFileId, setOnlyFileId] = useState<string | null>(null)
  const [focusTick, setFocusTick] = useState(0)

  const runningRef = useRef(false)
  const keyRef = useRef(0)
  const focusTargetRef = useRef<(() => HTMLElement | null | undefined) | null>(null)
  const controls = useRef<Partial<Record<FieldName, HTMLElement | null>>>({})
  const removeButtons = useRef(new Map<string, HTMLButtonElement>())
  const confirmButtonRef = useRef<HTMLButtonElement>(null)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)

  // Focus moves after the commit that renders its target, including after awaited hook calls.
  // Targets are always real controls: CareDialog's Tab containment restarts from the first
  // control when focus sits on a non-tabbable element.
  useEffect(() => {
    const resolve = focusTargetRef.current
    if (resolve === null) return
    focusTargetRef.current = null
    resolve()?.focus()
  }, [focusTick])

  const requestFocus = (resolve: () => HTMLElement | null | undefined) => {
    focusTargetRef.current = resolve
    setFocusTick((tick) => tick + 1)
  }

  const enabledRemoveButton = (fileId: string | undefined): HTMLButtonElement | undefined => {
    const button = fileId === undefined ? undefined : removeButtons.current.get(fileId)
    return button !== undefined && !button.disabled ? button : undefined
  }

  const enabledPicker = (): HTMLInputElement | undefined => {
    const picker = controls.current.files
    return picker instanceof HTMLInputElement && !picker.disabled ? picker : undefined
  }

  const busy = running !== null
  const linkedCount = currentItem?.fileIds.length ?? 0
  const room = Math.max(0, VAULT_LIMITS.fileIds - linkedCount - selected.length)

  const owned =
    attempt !== null &&
    vault.action !== null &&
    OWNED_ACTIONS[attempt.operation].includes(vault.action)
  const display = owned ? vault.protectedPendingDisplay : null
  const progress = owned ? vault.uploadProgress : null
  const hookError = owned ? vault.actionError : null

  // A failed file name is shown only when it belongs to this editor's own attempt.
  let failedKey: string | null = null
  if (attempt !== null && display !== null && display.name !== null) {
    if (display.action === 'upload_failed' && progress !== null) {
      const candidate = attempt.entries[progress.completed]
      if (candidate?.file.name === display.name) failedKey = candidate.key
    }
    if (failedKey === null && (display.action === 'upload_failed' || display.action === 'preflight_failed')) {
      failedKey = attempt.entries.find(({ file }) => file.name === display.name)?.key ?? null
    }
  }
  const failedEntry = failedKey === null ? null : selected.find(({ key }) => key === failedKey) ?? null

  const showProgress =
    running !== null &&
    progress !== null &&
    (display?.action === 'uploading' || display?.action === 'saving')

  let statusText: string | null = notice
  if (running !== null) {
    if (owned && vault.actionStatus === 'compensating') {
      statusText = 'Removing uploads that were not saved.'
    } else if (display?.action === 'uploading' && progress !== null) {
      statusText =
        progress.completed < progress.total
          ? `Uploading file ${progress.completed + 1} of ${progress.total}${progress.fileName ? `: ${progress.fileName}` : ''}.`
          : `Uploaded ${countFiles(progress.total)}.`
    } else if (display?.action === 'saving') {
      statusText = SAVING_STATUS[running]
    } else {
      statusText = CHECKING_STATUS[running]
    }
  }

  const errorText = hookError ?? localError
  const dialogError =
    errorText === null ? null : (
      <>
        <p>{errorText}</p>
        {failedEntry !== null && (
          <p className="mt-1">
            File not uploaded: <span className="break-all font-semibold">{failedEntry.file.name}</span>
          </p>
        )}
      </>
    )

  // Shared Vault_Activity handlers, plus edits that arrive without a key or pointer event.
  const activity = vaultActivityHandlers(vault.touch)

  const clearFeedback = (...fields: FieldName[]) => {
    if (fields.length > 0) {
      setFieldErrors((current) => {
        if (!fields.some((field) => current[field] !== undefined)) return current
        const next = { ...current }
        for (const field of fields) delete next[field]
        return next
      })
    }
    if (localError !== null) setLocalError(null)
    if (hookError !== null) vault.clearActionError()
    if (notice !== null) setNotice(null)
  }

  const begin = (operation: EditorOperation, entries: readonly SelectedFile[]) => {
    runningRef.current = true
    setRunning(operation)
    setAttempt({ operation, entries })
    setLocalError(null)
    setNotice(null)
  }

  const end = () => {
    runningRef.current = false
    setRunning(null)
  }

  const setTagError = (message: string) => {
    setFieldErrors((current) => ({ ...current, tags: message }))
    if (localError !== null) setLocalError(null)
    if (hookError !== null) vault.clearActionError()
  }

  const addTag = () => {
    if (busy) return
    const tag = tagInput.trim()
    if (!tag) {
      setTagError('Enter a tag before adding it.')
      return
    }
    if (tag.length > VAULT_LIMITS.tag) {
      setTagError(`Tags must be ${VAULT_LIMITS.tag} characters or fewer.`)
      return
    }
    if (tags.includes(tag)) {
      setTagError('Tags must be unique.')
      return
    }
    if (tags.length >= VAULT_LIMITS.tags) {
      setTagError(`You can add up to ${VAULT_LIMITS.tags} tags.`)
      return
    }

    setTags((current) => [...current, tag])
    setTagInput('')
    clearFeedback('tags')
  }

  const removeTag = (index: number) => {
    if (busy) return
    setTags((current) => current.filter((_, currentIndex) => currentIndex !== index))
    clearFeedback('tags')
    requestFocus(() => controls.current.tags)
  }

  const pickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const picked = Array.from(input.files ?? [])
    // Clearing the input lets the same file be chosen again after it is removed.
    input.value = ''
    if (busy || picked.length === 0) return

    const preflight = validateVaultFiles(picked, room)
    const added = preflight.accepted.map((file) => {
      keyRef.current += 1
      return { key: `vault-file-${keyRef.current}`, file }
    })
    const notAdded = preflight.rejected.map(({ file, error }) => {
      keyRef.current += 1
      return { key: `vault-rejected-${keyRef.current}`, name: file.name, error }
    })

    clearFeedback('files')
    if (added.length > 0) setSelected((current) => [...current, ...added])
    setRejected(notAdded)
    setNotice(selectionNotice(added.length, notAdded.length))
  }

  const removeSelected = (key: string) => {
    if (busy) return
    setSelected((current) => current.filter((entry) => entry.key !== key))
    clearFeedback('files')
    // Removing one selection always frees room, so the picker is enabled again.
    requestFocus(enabledPicker)
  }

  const validateDetails = (): { draft: VaultDraft; errors: FieldErrors; canonicalTags: string[] } => {
    const errors: FieldErrors = {}
    const trimmedTitle = title.trim()
    if (!trimmedTitle) errors.title = 'Enter a title.'
    else if (trimmedTitle.length > VAULT_LIMITS.title) {
      errors.title = `Title must be ${VAULT_LIMITS.title} characters or fewer.`
    }
    if (category === '') errors.category = 'Choose a category.'
    if (documentDate !== '' && parseLocalDate(documentDate) === null) {
      errors.date = 'Enter a valid document date.'
    }
    if (provider.length > VAULT_LIMITS.provider) {
      errors.provider = `Provider must be ${VAULT_LIMITS.provider} characters or fewer.`
    }
    if (notes.length > VAULT_LIMITS.notes) {
      errors.notes = `Notes must be ${VAULT_LIMITS.notes} characters or fewer.`
    }

    // A typed but unadded tag is saved too, matching the other Phase 8 editors.
    const pendingTag = tagInput.trim()
    const canonicalTags = [...tags, ...(pendingTag ? [pendingTag] : [])].map((tag) => tag.trim())
    if (canonicalTags.length > VAULT_LIMITS.tags) {
      errors.tags = `You can add up to ${VAULT_LIMITS.tags} tags.`
    } else {
      const seen = new Set<string>()
      for (const tag of canonicalTags) {
        if (!tag || tag.length > VAULT_LIMITS.tag) {
          errors.tags = `Each tag must be 1 to ${VAULT_LIMITS.tag} characters.`
          break
        }
        if (seen.has(tag)) {
          errors.tags = 'Tags must be unique.'
          break
        }
        seen.add(tag)
      }
    }

    const draft: VaultDraft = {
      title,
      category: category === '' ? 'other' : category,
      documentDate: documentDate === '' ? null : documentDate,
      // Record-level states are changed from the item views, never as an editor side effect.
      favorite: currentItem?.favorite ?? false,
      archived: currentItem?.archived ?? false,
    }
    if (provider.trim()) draft.provider = provider
    if (notes.trim()) draft.notes = notes
    if (canonicalTags.length > 0) draft.tags = canonicalTags

    if (Object.keys(errors).length === 0) {
      // Checking details before uploading avoids uploads that the record save would then reject.
      const built = buildVaultItem(
        {
          title: draft.title,
          category: draft.category,
          provider: draft.provider,
          notes: draft.notes,
          tags: draft.tags,
          favorite: draft.favorite,
          archived: draft.archived,
          fileIds: [PLACEHOLDER_FILE_ID],
        },
        draft.documentDate,
      )
      if ('error' in built) errors[builderErrorField(built.error) ?? 'title'] = built.error
    }

    return { draft, errors, canonicalTags }
  }

  const focusFirstError = (errors: FieldErrors) => {
    const field = FIELD_ORDER.find((name) => errors[name] !== undefined)
    if (field === undefined) return
    requestFocus(() =>
      field === 'files' && editing
        ? addButtonRef.current ?? controls.current.files
        : controls.current[field],
    )
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (runningRef.current) return

    const { draft, errors, canonicalTags } = validateDetails()
    if (!editing && selected.length === 0) errors.files = 'Choose at least one file to upload.'
    if (editing && selected.length > 0) {
      errors.files = 'Add the selected files or remove them from the list before saving changes.'
    }

    setLocalError(null)
    setNotice(null)
    if (hookError !== null) vault.clearActionError()

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      focusFirstError(errors)
      return
    }

    setFieldErrors({})
    setTags(canonicalTags)
    if (tagInput !== '') setTagInput('')

    const operation: EditorOperation = currentItem === null ? 'create' : 'update'
    const entries = [...selected]
    begin(operation, entries)
    try {
      const saved =
        currentItem === null
          ? await vault.create(draft, entries.map(({ file }) => file))
          : await vault.update(currentItem, draft)
      if (saved !== null) {
        end()
        onSaved?.(saved, operation)
        onClose()
        return
      }
      setLocalError(FALLBACK_ERRORS[operation])
    } catch {
      setLocalError(FALLBACK_ERRORS[operation])
    } finally {
      end()
    }
  }

  const addSelectedFiles = async () => {
    if (runningRef.current || currentItem === null || selected.length === 0) return

    clearFeedback('files')
    const entries = [...selected]
    const previousCount = currentItem.fileIds.length
    begin('add_files', entries)
    try {
      const saved = await vault.addFiles(currentItem, entries.map(({ file }) => file))
      if (saved !== null) {
        const addedKeys = new Set(entries.map(({ key }) => key))
        setSelected((current) => current.filter(({ key }) => !addedKeys.has(key)))
        setRejected([])
        setNotice(`${countFiles(entries.length)} added to this vault item.`)
        // The Add button is gone now. Stay in the file area: the picker, or the first new file
        // when the item is full.
        const firstAdded = saved.fileIds[previousCount]
        requestFocus(() => enabledPicker() ?? enabledRemoveButton(firstAdded))
        return
      }
      setLocalError(FALLBACK_ERRORS.add_files)
    } catch {
      setLocalError(FALLBACK_ERRORS.add_files)
    } finally {
      end()
    }
  }

  const performRemove = async (fileId: string) => {
    if (runningRef.current || currentItem === null) return

    begin('remove_file', [])
    const focusThisFile = () => enabledRemoveButton(fileId) ?? enabledPicker()
    const removedIndex = currentItem.fileIds.indexOf(fileId)
    try {
      const result = await vault.removeFile(currentItem, fileId)
      setConfirmingFileId(null)
      if (result === null) {
        setLocalError(FALLBACK_ERRORS.remove_file)
        requestFocus(focusThisFile)
        return
      }
      if (result.status === 'only-file') {
        setOnlyFileId(fileId)
        if (onRequestDelete) {
          // The guidance describes this action, so focusing it reads both.
          requestFocus(() => deleteButtonRef.current)
        } else {
          setNotice(ONLY_FILE_GUIDANCE)
          requestFocus(focusThisFile)
        }
        return
      }
      setNotice(result.status === 'removed' ? REMOVED_NOTICE : UNLINKED_NOTICE)
      // Move to the file that took the removed row's place, as in other list deletions.
      const remaining = result.item.fileIds
      const neighbor = remaining[Math.min(Math.max(removedIndex, 0), remaining.length - 1)]
      requestFocus(() => enabledRemoveButton(neighbor) ?? enabledPicker())
    } catch {
      setConfirmingFileId(null)
      setLocalError(FALLBACK_ERRORS.remove_file)
      requestFocus(focusThisFile)
    } finally {
      end()
    }
  }

  const requestRemove = async (fileId: string) => {
    if (runningRef.current || currentItem === null) return

    clearFeedback()
    setOnlyFileId(null)
    if (currentItem.fileIds.length > 1) {
      setConfirmingFileId(fileId)
      requestFocus(() => confirmButtonRef.current)
      return
    }
    // The hook decides authoritatively and sends no request for an item's only file.
    await performRemove(fileId)
  }

  const cancelRemove = (fileId: string) => {
    setConfirmingFileId(null)
    requestFocus(() => enabledRemoveButton(fileId))
  }

  const entryStatus = (entry: SelectedFile): string => {
    if (failedEntry?.key === entry.key) return 'Upload failed. Check this file, then try again.'
    if (running !== null && attempt !== null && progress !== null) {
      const index = attempt.entries.findIndex(({ key }) => key === entry.key)
      if (index >= 0 && display?.action === 'uploading') {
        if (index < progress.completed) return 'Uploaded'
        if (index === progress.completed) return 'Uploading…'
        return 'Waiting to upload'
      }
      if (index >= 0 && display?.action === 'saving') return 'Uploaded'
    }
    return editing ? 'Ready to add' : 'Ready to upload'
  }

  const countText = editing
    ? `${linkedCount} of ${VAULT_LIMITS.fileIds} files linked.${
        selected.length > 0 ? ` ${countFiles(selected.length)} selected to add.` : ''
      }`
    : `${selected.length} of ${VAULT_LIMITS.fileIds} files selected.`

  const saveLabel =
    running === 'create' || running === 'update'
      ? 'Saving…'
      : editing
        ? 'Save changes'
        : 'Save vault item'

  return (
    <CareDialog
      title={editing ? 'Edit vault item' : 'Add vault item'}
      description={
        editing
          ? 'Update the details, then choose Save changes. Adding or removing a file takes effect right away. Required fields are marked.'
          : `Add details and choose 1 to ${VAULT_LIMITS.fileIds} files. Files upload before the vault item is saved. Required fields are marked.`
      }
      onClose={onClose}
      pending={busy}
      error={dialogError}
      status={statusText}
      contentClassName="w-full"
      actions={
        <>
          <PillButton type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton
            type="submit"
            form={formId}
            aria-disabled={busy || undefined}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {saveLabel}
          </PillButton>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => void submit(event)}
        {...activity}
        onChangeCapture={() => vault.touch()}
      >
        <div className="flex min-w-0 flex-col gap-5">
          <Field id={titleId} label="Title" required error={fieldErrors.title}>
            {(a11y) => (
              <input
                {...a11y}
                id={titleId}
                ref={(node) => { controls.current.title = node }}
                data-care-dialog-initial-focus
                required
                type="text"
                autoComplete="off"
                maxLength={VAULT_LIMITS.title}
                readOnly={busy}
                value={title}
                className={cn(CONTROL, fieldErrors.title ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  setTitle(event.target.value)
                  clearFeedback('title')
                }}
              />
            )}
          </Field>

          <div className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2">
            <Field id={categoryId} label="Category" required error={fieldErrors.category}>
              {(a11y) => (
                <select
                  {...a11y}
                  id={categoryId}
                  ref={(node) => { controls.current.category = node }}
                  required
                  disabled={busy}
                  value={category}
                  className={cn(CONTROL, fieldErrors.category ? 'border-error' : 'border-hairline')}
                  onChange={(event) => {
                    setCategory(event.target.value as VaultCategory | '')
                    clearFeedback('category')
                  }}
                >
                  <option value="">Choose a category</option>
                  {VAULT_CATEGORIES.map((value) => (
                    <option key={value} value={value}>{VAULT_CATEGORY_LABELS[value]}</option>
                  ))}
                </select>
              )}
            </Field>

            <Field
              id={dateId}
              label="Document date"
              hint="Optional. The date shown on the document."
              error={fieldErrors.date}
            >
              {(a11y) => (
                <input
                  {...a11y}
                  id={dateId}
                  ref={(node) => { controls.current.date = node }}
                  type="date"
                  readOnly={busy}
                  value={documentDate}
                  className={cn(CONTROL, fieldErrors.date ? 'border-error' : 'border-hairline')}
                  onChange={(event) => {
                    setDocumentDate(event.target.value)
                    clearFeedback('date')
                  }}
                />
              )}
            </Field>
          </div>

          <Field
            id={providerId}
            label="Provider"
            hint="Optional. For example, a clinic, lab, pharmacy, or insurer."
            error={fieldErrors.provider}
          >
            {(a11y) => (
              <input
                {...a11y}
                id={providerId}
                ref={(node) => { controls.current.provider = node }}
                type="text"
                autoComplete="off"
                maxLength={VAULT_LIMITS.provider}
                readOnly={busy}
                value={provider}
                className={cn(CONTROL, fieldErrors.provider ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  setProvider(event.target.value)
                  clearFeedback('provider')
                }}
              />
            )}
          </Field>

          <Field
            id={notesId}
            label="Notes"
            hint={`Optional. ${notes.length}/${VAULT_LIMITS.notes} characters`}
            error={fieldErrors.notes}
          >
            {(a11y) => (
              <textarea
                {...a11y}
                id={notesId}
                ref={(node) => { controls.current.notes = node }}
                rows={4}
                maxLength={VAULT_LIMITS.notes}
                readOnly={busy}
                value={notes}
                className={cn(TEXTAREA, fieldErrors.notes ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  setNotes(event.target.value)
                  clearFeedback('notes')
                }}
              />
            )}
          </Field>

          <Field
            id={tagsId}
            label="Tags"
            hint={`Optional. Add up to ${VAULT_LIMITS.tags} unique tags, each ${VAULT_LIMITS.tag} characters or fewer.`}
            error={fieldErrors.tags}
          >
            {(a11y) => (
              <div className="min-w-0">
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
                  <input
                    {...a11y}
                    aria-describedby={joinIds(a11y['aria-describedby'], tagsCountId)}
                    id={tagsId}
                    ref={(node) => { controls.current.tags = node }}
                    type="text"
                    autoComplete="off"
                    placeholder="Add a tag"
                    readOnly={busy}
                    value={tagInput}
                    className={cn(
                      CONTROL,
                      'min-w-0 flex-1',
                      fieldErrors.tags ? 'border-error' : 'border-hairline',
                    )}
                    onChange={(event) => {
                      setTagInput(event.target.value)
                      clearFeedback('tags')
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addTag()
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    className={cn(OUTLINE_BUTTON, 'min-h-[52px] self-start')}
                    onClick={addTag}
                  >
                    Add tag
                  </button>
                </div>
                <p id={tagsCountId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                  {tags.length} of {VAULT_LIMITS.tags} tags added.
                </p>
                {tags.length > 0 && (
                  <ul aria-label="Added tags" className="mt-3 flex min-w-0 flex-wrap gap-2">
                    {tags.map((tag, index) => (
                      <li
                        key={`${tag}-${index}`}
                        className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-tertiary-fixed pl-3 text-on-tertiary-fixed-variant"
                      >
                        <span className="min-w-0 break-words font-label-md text-label-md">{tag}</span>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Remove tag ${tag}`}
                          className={cn(
                            'min-h-11 min-w-11 shrink-0 rounded-full px-2 font-label-md text-label-md text-on-tertiary-fixed-variant hover:bg-tertiary-fixed-dim disabled:cursor-not-allowed disabled:opacity-60',
                            FOCUS_RING,
                          )}
                          onClick={() => removeTag(index)}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Field>

          <section
            aria-labelledby={filesHeadingId}
            className="flex min-w-0 flex-col gap-4 rounded-2xl border border-hairline p-4"
          >
            <div className="min-w-0">
              <h3 id={filesHeadingId} className="font-title-md text-title-md text-on-surface">
                Files
              </h3>
              <p id={filesHintId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                {`JPEG, PNG, WebP, or PDF, up to ${VAULT_MAX_FILE_BYTES / MEBIBYTE} MiB each. A vault item holds 1 to ${VAULT_LIMITS.fileIds} files. ${VAULT_PREFLIGHT_NOTICE}`}
              </p>
              <p id={filesCountId} className="mt-2 font-label-lg text-label-lg text-on-surface">
                {countText}
              </p>
            </div>

            {currentItem !== null && (
              <div className="min-w-0">
                <h4 id={linkedHeadingId} className="font-label-lg text-label-lg text-on-surface">
                  Linked files
                </h4>
                <ul aria-labelledby={linkedHeadingId} className="mt-2 flex min-w-0 flex-col gap-2">
                  {currentItem.fileIds.map((fileId, index) => {
                    const metadata = vault.files.get(fileId)
                    const name = metadata?.originalName || `File ${index + 1}`
                    const confirming = confirmingFileId === fileId
                    return (
                      <li
                        key={fileId}
                        className="flex min-w-0 flex-col gap-3 rounded-2xl bg-surface-container-low px-4 py-3"
                      >
                        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <p className="break-all font-label-lg text-label-lg text-on-surface">{name}</p>
                            <p className="font-body-sm text-body-sm text-on-surface-variant">
                              {metadata
                                ? `${fileTypeLabel(metadata.contentType)} · ${formatBytes(metadata.sizeBytes)}`
                                : 'File details are unavailable.'}
                            </p>
                          </div>
                          {!confirming && (
                            <button
                              ref={(node) => {
                                if (node) removeButtons.current.set(fileId, node)
                                else removeButtons.current.delete(fileId)
                              }}
                              type="button"
                              disabled={busy}
                              aria-label={`Remove ${name}`}
                              aria-describedby={onlyFileId === fileId ? onlyFileGuidanceId : undefined}
                              className={cn(OUTLINE_BUTTON, 'w-full sm:w-auto')}
                              onClick={() => void requestRemove(fileId)}
                            >
                              Remove
                            </button>
                          )}
                        </div>

                        {confirming && (
                          <div
                            role="group"
                            aria-labelledby={confirmTextId}
                            className="flex min-w-0 flex-col gap-2 rounded-2xl border border-error/40 bg-surface-container-lowest p-3"
                          >
                            <p id={confirmTextId} className="break-words font-body-md text-body-md text-on-surface">
                              Remove <span className="break-all font-semibold">{name}</span>? It is unlinked
                              from this vault item and then deleted from storage.
                            </p>
                            <div className="flex min-w-0 flex-wrap gap-2">
                              <button
                                ref={confirmButtonRef}
                                type="button"
                                aria-disabled={busy || undefined}
                                className={DANGER_BUTTON}
                                onClick={() => void performRemove(fileId)}
                              >
                                {running === 'remove_file' ? 'Removing…' : 'Remove file'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                className={OUTLINE_BUTTON}
                                onClick={() => cancelRemove(fileId)}
                              >
                                Keep file
                              </button>
                            </div>
                          </div>
                        )}

                        {onlyFileId === fileId && (
                          <div className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-lowest p-3">
                            <p id={onlyFileGuidanceId} className="font-body-md text-body-md text-on-surface">
                              {ONLY_FILE_GUIDANCE}
                            </p>
                            {onRequestDelete && (
                              <button
                                ref={deleteButtonRef}
                                type="button"
                                disabled={busy}
                                aria-describedby={onlyFileGuidanceId}
                                className={cn(OUTLINE_BUTTON, 'w-full sm:w-auto sm:self-start')}
                                onClick={() => onRequestDelete?.(currentItem)}
                              >
                                Delete vault item
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            <div className="min-w-0">
              <label htmlFor={fileInputId} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
                {editing ? 'Add files' : 'Choose files'}
                {!editing && (
                  <span className="ml-1 font-body-sm text-body-sm text-on-surface-variant">(required)</span>
                )}
              </label>
              <input
                ref={(node) => { controls.current.files = node }}
                id={fileInputId}
                type="file"
                multiple
                accept={ACCEPTED_TYPES}
                disabled={busy || room === 0}
                aria-required={editing ? undefined : true}
                aria-invalid={fieldErrors.files ? true : undefined}
                aria-describedby={joinIds(
                  filesHintId,
                  filesCountId,
                  room === 0 && filesFullId,
                  fieldErrors.files && filesErrorId,
                  rejected.length > 0 && rejectedId,
                )}
                className={cn(FILE_INPUT, fieldErrors.files ? 'border-error' : 'border-hairline')}
                onChange={pickFiles}
              />
              {room === 0 && (
                <p id={filesFullId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                  {`A vault item can hold at most ${VAULT_LIMITS.fileIds} files. Remove a file to choose another.`}
                </p>
              )}
              {fieldErrors.files && (
                <p id={filesErrorId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
                  {fieldErrors.files}
                </p>
              )}
            </div>

            {rejected.length > 0 && (
              <div
                id={rejectedId}
                role="alert"
                aria-labelledby={rejectedHeadingId}
                className="min-w-0 rounded-2xl bg-error-container px-4 py-3 text-on-error-container"
              >
                <p id={rejectedHeadingId} className="font-label-lg text-label-lg">
                  {rejected.length === 1 ? 'This file was not added' : 'These files were not added'}
                </p>
                <ul className="mt-1 flex min-w-0 flex-col gap-1 font-body-sm text-body-sm">
                  {rejected.map((entry) => (
                    <li key={entry.key} className="break-words">
                      <span className="break-all font-semibold">{entry.name}</span>: {entry.error}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selected.length > 0 && (
              <div className="min-w-0">
                <h4 id={selectedHeadingId} className="font-label-lg text-label-lg text-on-surface">
                  {editing ? 'Files to add' : 'Selected files'}
                </h4>
                <ul aria-labelledby={selectedHeadingId} className="mt-2 flex min-w-0 flex-col gap-2">
                  {selected.map((entry) => {
                    const failed = failedEntry?.key === entry.key
                    return (
                      <li
                        key={entry.key}
                        className={cn(
                          'flex min-w-0 flex-col gap-2 rounded-2xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between',
                          failed ? 'border-error bg-error-container/40' : 'border-hairline bg-surface-container-lowest',
                        )}
                      >
                        <div className="min-w-0">
                          <p className="break-all font-label-lg text-label-lg text-on-surface">{entry.file.name}</p>
                          <p className="font-body-sm text-body-sm text-on-surface-variant">
                            {`${fileTypeLabel(entry.file.type)} · ${formatBytes(entry.file.size)}`}
                          </p>
                          <p
                            className={cn(
                              'font-body-sm text-body-sm',
                              failed ? 'font-semibold text-error' : 'text-on-surface-variant',
                            )}
                          >
                            {entryStatus(entry)}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Remove ${entry.file.name} from the selection`}
                          className={cn(OUTLINE_BUTTON, 'w-full sm:w-auto')}
                          onClick={() => removeSelected(entry.key)}
                        >
                          Remove
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {showProgress && progress !== null && (
              <div className="min-w-0">
                <ProgressBar
                  value={progress.total > 0 ? progress.completed / progress.total : 0}
                  label="Upload progress"
                />
                <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                  {`${progress.completed} of ${progress.total} files uploaded`}
                </p>
              </div>
            )}

            {currentItem !== null && selected.length > 0 && (
              <div className="flex min-w-0 flex-col gap-2">
                <button
                  ref={addButtonRef}
                  type="button"
                  aria-disabled={busy || undefined}
                  aria-describedby={joinIds(addHintId, fieldErrors.files && filesErrorId)}
                  className={cn(PRIMARY_BUTTON, 'w-full sm:w-auto sm:self-start')}
                  onClick={() => void addSelectedFiles()}
                >
                  {running === 'add_files' ? 'Adding files…' : `Add ${countFiles(selected.length)}`}
                </button>
                <p id={addHintId} className="font-body-sm text-body-sm text-on-surface-variant">
                  Adding files uploads them and links them to this vault item right away. Changes to the
                  details are saved only when you choose Save changes.
                </p>
              </div>
            )}
          </section>
        </div>
      </form>
    </CareDialog>
  )
}
