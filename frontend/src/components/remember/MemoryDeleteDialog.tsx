import { cn } from '../../lib/cn'
import type { Memory } from '../../lib/memory'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'
import { MEMORY_FOCUS_RING } from './memoryPresentation'

export interface MemoryDeleteDialogProps {
  memory: Memory
  /** The delete request is in flight: dismissal and confirm are inert. */
  pending?: boolean
  /** Quiet_Error from a failed delete; the memory stays and the confirm control offers a retry. */
  error?: string | null
  /** Called only from the explicit "Delete memory" control. */
  onConfirm(memory: Memory): void
  /** Called for Keep, Escape, and the close control. */
  onCancel(): void
}

/**
 * Explicit delete confirmation (Requirement 7.6) in the shared CareDialog, which moves focus in,
 * contains Tab, and returns focus to the opener while it is still on the page. Focus starts on
 * the safe "Keep memory" control.
 */
export function MemoryDeleteDialog({
  memory,
  pending = false,
  error = null,
  onConfirm,
  onCancel,
}: MemoryDeleteDialogProps) {
  return (
    <CareDialog
      title="Delete this memory?"
      description="This cannot be undone."
      dialogRole="alertdialog"
      onClose={onCancel}
      closeLabel="Close without deleting"
      pending={pending}
      error={error}
      status={pending ? 'Deleting the memory…' : null}
      actions={
        <>
          <PillButton
            variant="ghost"
            disabled={pending}
            className={MEMORY_FOCUS_RING}
            onClick={onCancel}
            data-care-dialog-initial-focus
          >
            Keep memory
          </PillButton>
          {/* aria-disabled keeps keyboard focus on this control while the request runs. */}
          <PillButton
            variant="dark"
            aria-disabled={pending || undefined}
            className={cn(MEMORY_FOCUS_RING, 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60')}
            onClick={() => {
              if (!pending) onConfirm(memory)
            }}
          >
            {pending ? 'Deleting…' : error ? 'Try deleting again' : 'Delete memory'}
          </PillButton>
        </>
      }
    >
      <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-surface-container-low p-space-md font-body-md text-body-md text-on-surface">
        {memory.text}
      </p>
    </CareDialog>
  )
}
