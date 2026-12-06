import { useEffect, useId, useRef, useState } from 'react'
import { useVault } from '../../lib/hooks/useVault'
import type { VaultGate } from '../../lib/hooks/useVaultGate'
import {
  VAULT_ACCESS_NOTICE,
  VAULT_GATE_NOTICE,
  VAULT_STORAGE_NOTICE,
  type VaultItem,
} from '../../lib/vault'
import { ErrorState, Icon, Skeleton } from '../ui'
import { vaultActivityHandlers } from './vaultActivity'
import { VaultCleanupNotice } from './VaultCleanupNotice'
import { VaultDeleteDialog } from './VaultDeleteDialog'
import { VaultEditor, type VaultEditorSaveMode } from './VaultEditor'
import { VaultItemList } from './VaultItemList'
import { VaultPreview } from './VaultPreview'
import { VaultToolbar } from './VaultToolbar'

/** Shown while unlocked: when this in-memory Vault session ends and what locking does. */
export const VAULT_IDLE_NOTICE =
  'The vault locks again after five minutes without activity, and right away if you hide this page, leave it, or sign out. Locking hides vault details and closes previews until you unlock again. Nothing is deleted.'

/** Outcomes for the page's polite live region. None names an item, file, tag, or provider. */
export const VAULT_PAGE_ANNOUNCEMENTS = Object.freeze({
  created: 'Vault item added.',
  updated: 'Vault item saved.',
  deleted: 'Vault item deleted.',
  favorited: 'Vault item marked as a favorite.',
  unfavorited: 'Vault item removed from favorites.',
  archived: 'Vault item archived.',
  restored: 'Vault item restored.',
})

const NOTICE_CLASS =
  'flex min-w-0 flex-col gap-space-sm rounded-2xl border border-error/40 bg-error-container p-space-md text-on-error-container sm:flex-row sm:items-center sm:justify-between'

const NOTICE_BUTTON =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-error px-space-md font-label-lg text-label-lg text-on-error-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error'

interface EditorState {
  /** A fresh key per opening, so every create or edit starts from the saved item. */
  key: number
  item: VaultItem | null
}

export interface VaultUnlockedProps {
  /** The page-owned gate. The page mounts this subtree only while `gate.status` is `unlocked`. */
  gate: VaultGate
}

/** VaultItemList labels its root section with its Documents heading. */
function documentsHeadingIn(container: HTMLElement | null): HTMLElement | null {
  const id = container?.querySelector('section[aria-labelledby]')?.getAttribute('aria-labelledby')
  return id ? document.getElementById(id) : null
}

/** The Delete control on one item's card while that card is on the page. */
function deleteControlIn(container: HTMLElement | null, itemId: string): HTMLElement | null {
  for (const card of container?.querySelectorAll<HTMLElement>('[data-vault-item-id]') ?? []) {
    if (card.dataset.vaultItemId === itemId) {
      return card.querySelector<HTMLElement>('button[aria-label^="Delete "]')
    }
  }
  return null
}

function hasLiveFocus(): boolean {
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body && active.isConnected
}

/**
 * Protected Vault content for one in-memory session. Mounting this subtree starts `useVault`, and
 * with it the item and file-metadata requests. Locking unmounts it, which clears that session.
 *
 * The page owns loading, list-error, and outcome announcements. The composed components own their
 * own dialogs, action errors, and focus, and every dialog renders in place without a transformed,
 * filtered, or backdrop-filtered ancestor.
 */
export function VaultUnlocked({ gate }: VaultUnlockedProps) {
  const vault = useVault({ enabled: gate.status === 'unlocked', gate })
  const uid = useId()
  const toggleErrorId = `${uid}-toggle-error`
  const metadataErrorId = `${uid}-metadata-error`
  const headingRef = useRef<HTMLHeadingElement>(null)
  const documentsRef = useRef<HTMLDivElement>(null)
  const editorSequence = useRef(0)

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [deleting, setDeleting] = useState<VaultItem | null>(null)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)

  // The privacy check that had focus is gone. Start keyboard and screen-reader users at the title.
  useEffect(() => {
    if (!hasLiveFocus()) headingRef.current?.focus()
  }, [])

  // CareDialog returns focus to its opener. When the opener has left the page, or a notice's
  // button disappeared with its notice, focus moves to the Documents heading instead of <body>.
  useEffect(() => {
    if (focusRequest === 0 || hasLiveFocus()) return
    const target = documentsHeadingIn(documentsRef.current) ?? headingRef.current
    target?.focus()
  }, [focusRequest])

  const requestFocusCheck = () => setFocusRequest((value) => value + 1)
  const fallbackFocus = () => documentsHeadingIn(documentsRef.current) ?? headingRef.current

  const loadingItems = vault.itemsError === null && vault.itemsLoading && vault.items.length === 0
  const itemsReady = vault.itemsError === null && !loadingItems
  // File details matter only for loaded items. A failed item list already offers a full retry.
  const metadataError =
    vault.itemsError === null && vault.items.length > 0 ? vault.metadataError : null
  // Card favorite and archive saves have no dialog, so the page shows their quiet error.
  const toggleError =
    (vault.action === 'favorite' || vault.action === 'archive') && vault.actionStatus === 'failed'
      ? vault.actionError
      : null
  // A failed list request leaves no earlier outcome announced.
  const liveMessage = vault.itemsError !== null ? '' : toggleError ?? announcement ?? ''

  const openCreate = () => {
    editorSequence.current += 1
    setAnnouncement(null)
    setEditor({ key: editorSequence.current, item: null })
  }

  const openEdit = (item: VaultItem) => {
    editorSequence.current += 1
    setAnnouncement(null)
    setEditor({ key: editorSequence.current, item })
  }

  const closeEditor = () => {
    setEditor(null)
    requestFocusCheck()
  }

  const announceSave = (_item: VaultItem, mode: VaultEditorSaveMode) => {
    setAnnouncement(mode === 'create' ? VAULT_PAGE_ANNOUNCEMENTS.created : VAULT_PAGE_ANNOUNCEMENTS.updated)
  }

  const requestDelete = (item: VaultItem) => {
    setAnnouncement(null)
    setDeleting(item)
  }

  // The editor closes first, so only the confirmation dialog stays open.
  const requestDeleteFromEditor = (item: VaultItem) => {
    setEditor(null)
    requestDelete(item)
  }

  const toggleFavorite = async (item: VaultItem) => {
    setAnnouncement(null)
    const saved = await vault.toggleFavorite(item)
    if (saved !== null) {
      setAnnouncement(saved.favorite ? VAULT_PAGE_ANNOUNCEMENTS.favorited : VAULT_PAGE_ANNOUNCEMENTS.unfavorited)
    }
    return saved
  }

  const toggleArchive = async (item: VaultItem) => {
    setAnnouncement(null)
    const saved = await vault.toggleArchive(item)
    if (saved !== null) {
      setAnnouncement(saved.archived ? VAULT_PAGE_ANNOUNCEMENTS.archived : VAULT_PAGE_ANNOUNCEMENTS.restored)
    }
    return saved
  }

  const dismissToggleError = () => {
    vault.clearActionError()
    requestFocusCheck()
  }

  const retryItems = () => {
    setAnnouncement(null)
    void vault.reload()
    requestFocusCheck()
  }

  const retryMetadata = () => {
    void vault.reloadMetadata()
    requestFocusCheck()
  }

  return (
    <div className="flex min-w-0 flex-col gap-space-lg" {...vaultActivityHandlers(vault.touch)}>
      <div className="flex min-w-0 flex-col gap-space-md">
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="break-words rounded-xl font-display-lg-mobile text-display-lg-mobile text-on-surface focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary lg:text-display-lg"
          >
            Private Vault
          </h2>
          <p className="mt-1 flex min-w-0 items-center gap-1.5 font-label-lg text-label-lg text-secondary">
            <Icon name="lock_open" className="text-[18px]" />
            Vault unlocked.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-space-xs rounded-3xl bg-surface-container-low p-4 font-body-md text-body-md text-on-surface-variant sm:p-space-lg">
          <p className="text-on-surface">{VAULT_IDLE_NOTICE}</p>
          <p>{VAULT_STORAGE_NOTICE}</p>
          <p>{VAULT_ACCESS_NOTICE}</p>
          <p>{VAULT_GATE_NOTICE}</p>
        </div>
      </div>

      <VaultToolbar vault={vault} gate={gate} onCreate={itemsReady ? openCreate : undefined} />

      <VaultCleanupNotice vault={vault} returnFocus={fallbackFocus} />

      {toggleError !== null && (
        <div className={NOTICE_CLASS}>
          <p id={toggleErrorId} className="min-w-0 break-words font-body-md text-body-md">
            {toggleError}
          </p>
          <button
            type="button"
            aria-describedby={toggleErrorId}
            className={NOTICE_BUTTON}
            onClick={dismissToggleError}
          >
            Dismiss
          </button>
        </div>
      )}

      {metadataError !== null && (
        <div role="alert" className={NOTICE_CLASS}>
          <p id={metadataErrorId} className="min-w-0 break-words font-body-md text-body-md">
            {metadataError}
          </p>
          <button
            type="button"
            aria-describedby={metadataErrorId}
            className={NOTICE_BUTTON}
            onClick={retryMetadata}
          >
            Try again
          </button>
        </div>
      )}

      <div ref={documentsRef} className="flex min-w-0 flex-col gap-space-md">
        <VaultItemList
          vault={{ ...vault, toggleFavorite, toggleArchive }}
          gate={gate}
          onEdit={openEdit}
          onRequestDelete={requestDelete}
          renderFileActions={(item) => <VaultPreview vault={vault} item={item} />}
        />

        {vault.itemsError !== null ? (
          <div className="[&_button]:min-h-11">
            <ErrorState message={vault.itemsError} onRetry={retryItems} />
          </div>
        ) : loadingItems ? (
          <div
            role="status"
            aria-label="Loading vault documents"
            className="flex min-w-0 flex-col gap-3 rounded-3xl bg-surface-container-lowest p-space-lg shadow-glow"
          >
            <Skeleton className="h-6 w-40 max-w-full motion-reduce:animate-none" />
            <Skeleton className="h-24 w-full motion-reduce:animate-none" />
            <Skeleton className="h-16 w-full motion-reduce:animate-none" />
            <span className="sr-only">Loading your vault documents…</span>
          </div>
        ) : null}
      </div>

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>

      {editor !== null && (
        <VaultEditor
          key={editor.key}
          vault={vault}
          item={editor.item}
          onClose={closeEditor}
          onSaved={announceSave}
          onRequestDelete={requestDeleteFromEditor}
        />
      )}

      {deleting !== null && (
        <VaultDeleteDialog
          key={deleting.id}
          vault={vault}
          item={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => setAnnouncement(VAULT_PAGE_ANNOUNCEMENTS.deleted)}
          returnFocus={() => deleteControlIn(documentsRef.current, deleting.id) ?? fallbackFocus()}
        />
      )}
    </div>
  )
}
