import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { useOptionalOffline } from '../../lib/offline/OfflineProvider'
import { clearOfflineQueue } from '../../lib/offline/queue'
import { initials } from '../../lib/profile'
import { LogoutConfirm } from '../offline/LogoutConfirm'
import { PillButton } from '../ui/PillButton'
import { useToast } from '../ui/Toast'

/** Content-free Quiet_Error when the waiting logs could not be deleted; the user stays signed in. */
const CLEAR_QUEUE_ERROR = "Couldn't delete the waiting logs on this device. Please try again."

export function AvatarMenu() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  // Null outside OfflineProvider: Log out then signs out directly, as before Phase 10.
  const offline = useOptionalOffline()
  const [open, setOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const signOut = () => {
    logout()
    navigate('/login', { replace: true })
  }

  const waitingCount = offline?.waitingCount ?? 0

  const onLogout = () => {
    if (!offline || !offline.userId || waitingCount === 0) {
      signOut()
      return
    }
    // The menu item unmounts with the menu, so focus the trigger first: LogoutConfirm captures the
    // focused element as its opener and returns focus there when it closes.
    triggerRef.current?.focus()
    setOpen(false)
    setConfirmOpen(true)
  }

  const onConfirm = async () => {
    if (pending || !offline?.userId) return
    setPending(true)
    try {
      await clearOfflineQueue(offline.userId, offline.store ?? undefined)
    } catch {
      // Never sign out with waiting logs left behind: keep the session and the dialog open.
      setPending(false)
      toast.show(CLEAR_QUEUE_ERROR, 'error')
      return
    }
    setPending(false)
    setConfirmOpen(false)
    signOut()
  }

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="relative flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-high"
      >
        <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-container font-label-lg text-label-lg text-on-primary-container">{initials(user?.name)}</span>
        <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-primary-container ring-2 ring-surface" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-12 w-64 rounded-3xl border border-hairline bg-surface-container-lowest p-4 shadow-sheet">
          <p className="truncate font-title-md text-title-md text-on-surface">{user?.name ?? 'Guest'}</p>
          <p className="mb-3 truncate font-body-sm text-body-sm text-on-surface-variant">{user?.email}</p>
          <PillButton
            variant="ghost"
            icon="restart_alt"
            fullWidth
            role="menuitem"
            className="mb-2"
            onClick={() => {
              setOpen(false)
              navigate('/onboarding?step=1')
            }}
          >
            Redo onboarding
          </PillButton>
          <PillButton
            variant="ghost"
            icon="notifications"
            fullWidth
            role="menuitem"
            className="mb-2 min-h-11"
            onClick={() => {
              setOpen(false)
              navigate('/settings/reminders')
            }}
          >
            Reminders
          </PillButton>
          <PillButton
            variant="ghost"
            icon="health_and_safety"
            fullWidth
            role="menuitem"
            className="mb-2 min-h-11"
            onClick={() => {
              setOpen(false)
              navigate('/settings/health-profile')
            }}
          >
            Health profile
          </PillButton>
          <PillButton
            variant="ghost"
            icon="rate_review"
            fullWidth
            role="menuitem"
            className="mb-2 min-h-11"
            onClick={() => {
              setOpen(false)
              navigate('/settings/feedback')
            }}
          >
            Send feedback
          </PillButton>
          <PillButton variant="ghost" icon="logout" fullWidth role="menuitem" onClick={onLogout}>
            Log out
          </PillButton>
        </div>
      )}
      {/* Portaled: the header's backdrop-filter would otherwise contain the dialog's fixed overlay. */}
      {confirmOpen &&
        createPortal(
          <LogoutConfirm
            count={waitingCount}
            open={confirmOpen}
            pending={pending}
            onConfirm={() => void onConfirm()}
            onCancel={() => {
              if (!pending) setConfirmOpen(false)
            }}
          />,
          document.body,
        )}
    </div>
  )
}
