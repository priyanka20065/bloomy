import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '../../lib/cn'
import { VAULT_CLEANUP_ERROR, type UseVaultResult } from '../../lib/hooks/useVault'
import { Icon } from '../ui/Icon'
import { vaultActivityHandlers } from './vaultActivity'

/** The useVault members this notice reads. A page can pass its useVault result directly. */
export type VaultCleanupNoticeVault = Pick<
  UseVaultResult,
  'pendingCleanup' | 'retryCleanup' | 'action' | 'actionStatus' | 'actionError' | 'touch'
>

export interface VaultCleanupNoticeProps {
  vault: VaultCleanupNoticeVault
  /**
   * Resolves the control that receives focus when a successful retry removes this notice while
   * its Retry control had focus. Without it, the browser decides where focus goes.
   */
  returnFocus?(): HTMLElement | null | undefined
  className?: string
}

export const VAULT_CLEANUP_NOTICE_TITLE = 'Unlinked file cleanup'

/** Truthful scope: retry entries live only in memory for the current unlocked Vault session. */
export const VAULT_CLEANUP_SESSION_NOTE =
  'You can retry while the vault is unlocked. Unlinked files stay in encrypted storage under your account until cleanup succeeds.'

/** Announced after a retry this notice started has deleted every file waiting for cleanup. */
export const VAULT_CLEANUP_DONE_STATUS = 'Cleanup finished. Every file waiting for cleanup was deleted.'

const RETRYING_STATUS = 'Retrying cleanup.'

const RETRY_BUTTON =
  'inline-flex min-h-11 min-w-11 w-full items-center justify-center gap-1.5 rounded-full border-[1.5px] border-primary-container bg-surface-container-lowest px-4 py-2 font-label-lg text-label-lg text-secondary transition-colors hover:bg-blush focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:cursor-wait aria-disabled:opacity-60 motion-reduce:transition-none sm:w-auto sm:self-start'

type RetryPhase = 'idle' | 'retrying' | 'failed' | 'done'

const unlinkedSentence = (count: number): string =>
  count === 1
    ? '1 file is no longer linked to a vault item, but Bloomly could not delete it from storage yet.'
    : `${count} files are no longer linked to a vault item, but Bloomly could not delete them from storage yet.`

/**
 * Quiet retry for files that no Vault_Item links to any more because a compensating delete or a
 * removed file's delete failed.
 *
 * Everything shown comes from `pendingCleanup`, which useVault keeps only in memory and empties
 * synchronously at every lock, so no count, retry control, or error outlives the Vault session.
 * Entries hold file ids only, and this notice shows no filename. The hook's session-wide action
 * error is shown only for a retry this notice started.
 */
export function VaultCleanupNotice({ vault, returnFocus, className }: VaultCleanupNoticeProps) {
  const { pendingCleanup, retryCleanup, touch } = vault
  const uid = useId()
  const headingId = `${uid}-heading`
  const [phase, setPhase] = useState<RetryPhase>('idle')
  const [focusRequest, setFocusRequest] = useState(0)
  const mountedRef = useRef(false)
  const runningRef = useRef(false)
  const returnFocusRef = useRef(returnFocus)

  useEffect(() => {
    returnFocusRef.current = returnFocus
  }, [returnFocus])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // The Retry control leaves with the notice. Keep keyboard focus on the page, not the body.
  useEffect(() => {
    if (focusRequest === 0) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && active.isConnected) return
    const target = returnFocusRef.current?.()
    if (target?.isConnected) target.focus({ preventScroll: true })
  }, [focusRequest])

  const fileCount = new Set(
    pendingCleanup.flatMap(({ fileIds }) => fileIds.map((fileId) => fileId.toLowerCase())),
  ).size
  const pending = fileCount > 0
  const retrying = phase === 'retrying'

  const retry = async () => {
    if (runningRef.current) return
    const keys = pendingCleanup.map(({ key }) => key)
    if (keys.length === 0) return

    runningRef.current = true
    setPhase('retrying')
    let cleaned = true
    try {
      // Each call retries only the file ids the hook kept for that failed cleanup.
      for (const key of keys) {
        if (!(await retryCleanup(key))) cleaned = false
        if (!mountedRef.current) return
      }
    } catch {
      cleaned = false
    } finally {
      runningRef.current = false
    }

    if (!mountedRef.current) return
    setPhase(cleaned ? 'done' : 'failed')
    if (cleaned) setFocusRequest((value) => value + 1)
  }

  const hookError =
    vault.action === 'cleanup' && vault.actionStatus === 'failed' ? vault.actionError : null
  const failure = phase === 'failed' && pending ? hookError ?? VAULT_CLEANUP_ERROR : null
  const statusText = retrying
    ? RETRYING_STATUS
    : phase === 'done' && !pending
      ? VAULT_CLEANUP_DONE_STATUS
      : ''

  return (
    <>
      {pending && (
        <section
          aria-labelledby={headingId}
          className={cn(
            'flex min-w-0 flex-col gap-3 rounded-3xl border border-hairline bg-surface-container-low p-4 sm:p-5',
            className,
          )}
          {...vaultActivityHandlers(touch)}
        >
          <div className="flex min-w-0 items-start gap-3">
            <Icon name="delete_sweep" className="mt-0.5 shrink-0 text-[22px] text-secondary" />
            <div className="min-w-0">
              <h3 id={headingId} className="font-title-md text-title-md text-on-surface">
                {VAULT_CLEANUP_NOTICE_TITLE}
              </h3>
              <p className="mt-1 font-body-md text-body-md text-on-surface">
                {unlinkedSentence(fileCount)}
              </p>
              <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                {VAULT_CLEANUP_SESSION_NOTE}
              </p>
            </div>
          </div>

          {failure !== null && (
            <p
              role="alert"
              className="rounded-2xl bg-error-container px-4 py-3 font-body-md text-body-md text-on-error-container"
            >
              {failure}
            </p>
          )}

          {/* aria-disabled keeps keyboard focus on this control while the retry runs. */}
          <button
            type="button"
            aria-disabled={retrying || undefined}
            className={RETRY_BUTTON}
            onClick={() => void retry()}
          >
            <Icon name="refresh" className="text-[20px]" />
            {retrying ? 'Retrying cleanup…' : 'Retry cleanup'}
          </button>
        </section>
      )}

      {/* Present before any outcome so assistive technology announces the change politely. */}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusText}
      </p>
    </>
  )
}
