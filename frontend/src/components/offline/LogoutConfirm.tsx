import { cn } from '../../lib/cn'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

/** Generated_Copy stating how many logs wait and what signing out does to them (Requirement 15.1). */
export function logoutConfirmMessage(count: number): string {
  return count === 1
    ? "1 log is waiting to sync on this device. If you sign out now, it will be deleted from this device and won't be saved."
    : `${count} logs are waiting to sync on this device. If you sign out now, they will be deleted from this device and won't be saved.`
}

export interface LogoutConfirmProps {
  /** Number of the Current_User's Queued_Entries. */
  count: number
  /** Renders the dialog only while true; mounting captures the opener for focus restoration. */
  open: boolean
  /** Called only from the explicit "Sign out and delete" control (Requirement 15.2). */
  onConfirm(): void
  /** Called for "Keep me signed in" and Escape (Requirement 15.3). */
  onCancel(): void
  /** Sign-out is in flight: Escape, cancel, and confirm are inert. */
  pending?: boolean
}

/**
 * Log-out confirmation shown when logs wait in the Offline_Queue. Built on the shared CareDialog,
 * which moves focus in, contains Tab, handles Escape, and returns focus to the opener. Focus
 * starts on the safe "Keep me signed in" control. Contains no User_Entered_Content.
 */
export function LogoutConfirm({ count, open, onConfirm, onCancel, pending = false }: LogoutConfirmProps) {
  if (!open) return null

  return (
    <CareDialog
      title="Sign out and delete waiting logs?"
      description={logoutConfirmMessage(count)}
      dialogRole="alertdialog"
      onClose={onCancel}
      showCloseButton={false}
      pending={pending}
      status={pending ? 'Signing out…' : null}
      actions={
        <>
          <PillButton
            variant="ghost"
            disabled={pending}
            className={FOCUS_RING}
            onClick={onCancel}
            data-care-dialog-initial-focus
          >
            Keep me signed in
          </PillButton>
          {/* aria-disabled keeps keyboard focus on this control while sign-out runs. */}
          <PillButton
            variant="dark"
            aria-disabled={pending || undefined}
            className={cn(FOCUS_RING, 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60')}
            onClick={() => {
              if (!pending) onConfirm()
            }}
          >
            Sign out and delete
          </PillButton>
        </>
      }
    >
      <p className="font-body-md text-body-md text-on-surface-variant">
        Logs that have synced stay saved to your account.
      </p>
    </CareDialog>
  )
}
