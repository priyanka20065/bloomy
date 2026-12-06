import { useEffect, useRef, useState } from 'react'
import { cn } from '../../lib/cn'
import { VAULT_DELETE_ERROR, type UseVaultResult } from '../../lib/hooks/useVault'
import type { VaultItem } from '../../lib/vault'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'
import { vaultActivityHandlers } from './vaultActivity'
import { VAULT_CATEGORY_LABELS } from './vaultPresentation'

/** The useVault members this dialog reads. A page can pass its useVault result directly. */
export type VaultDeleteDialogVault = Pick<
  UseVaultResult,
  | 'items'
  | 'remove'
  | 'retryDelete'
  | 'pendingDeleteRetry'
  | 'action'
  | 'actionStatus'
  | 'actionError'
  | 'clearActionError'
  | 'touch'
>

export interface VaultDeleteDialogProps {
  vault: VaultDeleteDialogVault
  /**
   * The Vault_Item to delete. Mount one dialog per request, for example with `key={item.id}`.
   * The dialog renders nothing once the item is no longer in the unlocked session.
   */
  item: VaultItem
  /**
   * Called for Keep, Escape, and the close control, after a confirmed deletion, and when the item
   * leaves the session (for example at lock) while no deletion is running.
   */
  onClose(): void
  /** Called once, just before onClose, after useVault confirms the complete deletion. */
  onDeleted?(item: VaultItem): void
  /**
   * Resolves the control that receives focus when the control that opened this dialog has left
   * the page: after a deletion removed the item's card, or when the request came from an editor
   * that has since closed. While the opener is still on the page, focus returns to the opener.
   */
  returnFocus?(): HTMLElement | null | undefined
}

/** Shown for a one-file item, which includes every request from the editor's only-file guidance. */
export const VAULT_DELETE_ONLY_FILE_NOTE =
  'A vault item must keep at least one file, so its last file can be removed only by deleting the whole item.'

const DELETING_STATUS = 'Deleting the vault item…'

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

type DeletePhase = 'confirm' | 'deleting' | 'failed'

const linkedFiles = (count: number): string => `${count} linked ${count === 1 ? 'file' : 'files'}`

const deletedFiles = (count: number): string =>
  count === 1 ? 'that file' : count === 2 ? 'both files' : `all ${count} files`

/** The focused element, or null when nothing (only the body) has focus. */
function focusedElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body ? active : null
}

/**
 * Explicit confirmation for deleting one unlocked Vault_Item together with its linked files.
 *
 * useVault deletes through one transactional record DELETE and counts only an exact 204 as
 * success, so this dialog reports nothing as deleted until `remove` or `retryDelete` resolves
 * true. After any other outcome the item stays, the dialog stays open, and a quiet error offers a
 * retry. The hook's session-wide action error is shown only for a deletion this dialog started.
 */
export function VaultDeleteDialog({
  vault,
  item,
  onClose,
  onDeleted,
  returnFocus,
}: VaultDeleteDialogProps) {
  const [phase, setPhase] = useState<DeletePhase>('confirm')
  const mountedRef = useRef(false)
  const runningRef = useRef(false)
  const closedRef = useRef(false)
  // Captured during the first render, as CareDialog captures its opener, before focus moves in.
  const openerRef = useRef<HTMLElement | null>(focusedElement())
  const onCloseRef = useRef(onClose)
  const onDeletedRef = useRef(onDeleted)
  const returnFocusRef = useRef(returnFocus)

  useEffect(() => {
    onCloseRef.current = onClose
    onDeletedRef.current = onDeleted
    returnFocusRef.current = returnFocus
  }, [onClose, onDeleted, returnFocus])

  useEffect(() => {
    mountedRef.current = true
    const opener = openerRef.current
    return () => {
      mountedRef.current = false
      // CareDialog returns focus to its opener while that control is still on the page.
      if (opener?.isConnected) return
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body && active.isConnected) return
      const target = returnFocusRef.current?.()
      if (target?.isConnected) target.focus({ preventScroll: true })
    }
  }, [])

  const current = vault.items.find(({ id }) => id === item.id) ?? null
  const present = current !== null

  // A lock clears the session and a reload can drop the item. Neither leaves a hidden dialog open.
  useEffect(() => {
    if (present || phase === 'deleting' || closedRef.current) return
    closedRef.current = true
    onCloseRef.current()
  }, [present, phase])

  const deleting = phase === 'deleting'
  const failed = phase === 'failed'
  const hookError =
    vault.action === 'delete' && vault.actionStatus === 'failed' ? vault.actionError : null
  const error = failed ? hookError ?? VAULT_DELETE_ERROR : null

  const close = () => {
    if (runningRef.current || closedRef.current) return
    closedRef.current = true
    // The hook keeps one session-wide error. Clear it only when this dialog is showing it.
    if (failed && hookError !== null) vault.clearActionError()
    onCloseRef.current()
  }

  const confirm = async () => {
    if (runningRef.current || closedRef.current || current === null) return
    runningRef.current = true
    const target = current
    const retrying = failed && vault.pendingDeleteRetry?.id === target.id
    setPhase('deleting')

    let deleted = false
    try {
      deleted = retrying ? await vault.retryDelete() : await vault.remove(target)
    } catch {
      deleted = false
    } finally {
      runningRef.current = false
    }

    if (!mountedRef.current || closedRef.current) return
    if (deleted) {
      closedRef.current = true
      onDeletedRef.current?.(target)
      onCloseRef.current()
      return
    }
    setPhase('failed')
  }

  if (current === null) return null

  const count = current.fileIds.length

  return (
    // display: contents adds no box. The capture handlers still see every key, pointer, touch,
    // and click inside the dialog, including the header and footer controls.
    <div className="contents" {...vaultActivityHandlers(vault.touch)}>
      <CareDialog
        title="Delete vault item?"
        description={`This vault item has ${linkedFiles(count)}. Deleting the item also deletes ${deletedFiles(count)} from encrypted storage.`}
        dialogRole="alertdialog"
        onClose={close}
        closeLabel="Close without deleting"
        pending={deleting}
        error={error}
        status={deleting ? DELETING_STATUS : null}
        actions={
          <>
            <PillButton
              variant="ghost"
              disabled={deleting}
              className={FOCUS_RING}
              onClick={close}
              data-care-dialog-initial-focus
            >
              Keep vault item
            </PillButton>
            {/* aria-disabled keeps keyboard focus on this control while the request runs. */}
            <PillButton
              variant="dark"
              aria-disabled={deleting || undefined}
              className={cn(FOCUS_RING, 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60')}
              onClick={() => void confirm()}
            >
              {deleting ? 'Deleting…' : failed ? 'Try deleting again' : 'Delete vault item'}
            </PillButton>
          </>
        }
      >
        <div className="flex min-w-0 flex-col gap-1 rounded-2xl bg-surface-container-low p-space-md">
          <p className="font-label-md text-label-md text-secondary">
            {VAULT_CATEGORY_LABELS[current.category]}
          </p>
          <p className="break-words font-title-md text-title-md text-on-surface">{current.title}</p>
        </div>
        {count === 1 && (
          <p className="mt-space-md font-body-md text-body-md text-on-surface">
            {VAULT_DELETE_ONLY_FILE_NOTE}
          </p>
        )}
        <p className="mt-space-md font-body-md text-body-md text-on-surface-variant">
          This cannot be undone.
        </p>
      </CareDialog>
    </div>
  )
}
