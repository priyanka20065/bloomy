import { useEffect, useRef, useState } from 'react'
import { cn } from '../../lib/cn'
import type { Medicine } from '../../lib/medicines'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'

export const MEDICINE_DELETE_LOGS_NOTICE = 'Its saved logs will also be deleted.'

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

/**
 * Discloses the cascaded log deletion. A number appears only for logs this page has loaded
 * without error, so the dialog never claims a count it has not seen.
 */
export function medicineDeleteDisclosure(loadedLogCount: number | null): string {
  if (loadedLogCount === null || loadedLogCount <= 0) return MEDICINE_DELETE_LOGS_NOTICE
  const logs = `${loadedLogCount} ${loadedLogCount === 1 ? 'log' : 'logs'}`
  return `Its saved logs will also be deleted, including the ${logs} loaded on this page.`
}

export interface MedicineDeleteDialogProps {
  medicine: Medicine
  /** Logs loaded for this medicine, or null while logs are loading or failed to load. */
  loadedLogCount: number | null
  /** Runs only after the user presses the delete control. Resolves true after a confirmed delete. */
  onConfirm(medicine: Medicine): Promise<boolean>
  /** Called after Keep, Escape, the close control, or once the delete request settles. */
  onClose(deleted: boolean): void
  /** Blocks the delete control while another medicine write runs. */
  disabled?: boolean
}

/**
 * Explicit confirmation before a medicine and every associated log are deleted. The dialog
 * closes once the request settles; a failure is shown quietly on the medicine's card, which stays.
 */
export function MedicineDeleteDialog({
  medicine,
  loadedLogCount,
  onConfirm,
  onClose,
  disabled = false,
}: MedicineDeleteDialogProps) {
  const [deleting, setDeleting] = useState(false)
  const runningRef = useRef(false)
  const closedRef = useRef(false)
  const mountedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const close = (deleted: boolean) => {
    if (closedRef.current) return
    closedRef.current = true
    onClose(deleted)
  }

  const keep = () => {
    if (!runningRef.current) close(false)
  }

  const confirm = async () => {
    if (runningRef.current || closedRef.current || disabled) return
    runningRef.current = true
    setDeleting(true)
    let deleted = false
    try {
      deleted = await onConfirm(medicine)
    } catch {
      deleted = false
    } finally {
      runningRef.current = false
    }
    if (mountedRef.current) close(deleted)
  }

  return (
    <CareDialog
      title={`Delete ${medicine.name}?`}
      description={medicineDeleteDisclosure(loadedLogCount)}
      dialogRole="alertdialog"
      onClose={keep}
      closeLabel="Close without deleting"
      pending={deleting}
      status={deleting ? 'Deleting the medicine…' : null}
      actions={
        <>
          <PillButton
            variant="ghost"
            disabled={deleting}
            className={FOCUS_RING}
            onClick={keep}
            data-care-dialog-initial-focus
          >
            Keep medicine
          </PillButton>
          <PillButton
            variant="dark"
            aria-disabled={deleting || disabled || undefined}
            className={cn(FOCUS_RING, 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60')}
            onClick={() => void confirm()}
          >
            {deleting ? 'Deleting…' : 'Delete medicine and logs'}
          </PillButton>
        </>
      }
    >
      <p className="font-body-md text-body-md text-on-surface-variant">This cannot be undone.</p>
    </CareDialog>
  )
}
