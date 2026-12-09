/** Wraps every /life/partner screen: nothing inside shows until the Partner password was entered. */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Outlet } from 'react-router-dom'
import { CareDialog } from '../care/CareDialog'
import { BunnyAvatar, Card, ErrorState, PillButton, Skeleton } from '../ui'
import { lockErrorMessage, partnerLockApi, usePartnerUnlocked } from '../../lib/partnerLock'
import { PasswordField, passwordRuleError } from './PasswordField'

type View = 'loading' | 'error' | 'set' | 'unlock' | 'forgot'

function LockCard({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <Card as="section" aria-labelledby="partner-lock-heading" className="mx-auto flex w-full max-w-md flex-col gap-4">
      <div className="flex items-center gap-3">
        <BunnyAvatar size="sm" alt="" />
        <h2 id="partner-lock-heading" className="font-headline-sm text-headline-sm text-on-surface">
          {title}
        </h2>
      </div>
      {intro && <p className="font-body-md text-body-md text-on-surface-variant">{intro}</p>}
      {children}
    </Card>
  )
}

export function PartnerLockGate() {
  const unlocked = usePartnerUnlocked()
  const [view, setView] = useState<View>('loading')
  const alive = useRef(true)

  const loadStatus = useCallback(async () => {
    setView('loading')
    try {
      const s = await partnerLockApi.status()
      if (alive.current) setView(s.hasPassword ? 'unlock' : 'set')
    } catch {
      if (alive.current) setView('error')
    }
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // Whenever the area is locked (first visit, timeout, 423, lock now) ask the server which form to show.
  useEffect(() => {
    if (!unlocked) void loadStatus()
  }, [unlocked, loadStatus])

  if (unlocked) return <Outlet />
  if (view === 'loading') {
    return (
      <Card role="status" aria-label="Loading Partner" className="mx-auto flex w-full max-w-md flex-col gap-3">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-12 w-full" />
      </Card>
    )
  }
  if (view === 'error') {
    return (
      <>
        <h2 className="sr-only">Partner</h2>
        <ErrorState message="We could not check your Partner password." onRetry={() => void loadStatus()} />
      </>
    )
  }
  if (view === 'set') return <SetPassword onAlreadySet={() => setView('unlock')} />
  if (view === 'forgot') return <ForgotPassword onBack={() => setView('unlock')} />
  return <EnterPassword onForgot={() => setView('forgot')} />
}

function SetPassword({ onAlreadySet }: { onAlreadySet: () => void }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const rule = passwordRuleError(password)
    if (rule) return setError(rule)
    if (password !== confirm) return setError('The two passwords do not match.')
    setBusy(true)
    setError(null)
    try {
      await partnerLockApi.set(password)
    } catch (err) {
      setError(lockErrorMessage(err, 'Your Partner password was not saved.'))
      if ((err as { code?: string }).code === 'partner_password_already_set') onAlreadySet()
      setBusy(false)
    }
  }

  return (
    <LockCard
      title="Set your Partner password"
      intro="Messages and shared details stay behind this password. Choose one that only you know."
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <PasswordField
          label="Partner password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          autoFocus
          disabled={busy}
          hint="Use 4 to 64 characters. It must be different from the password you use to sign in to the app."
        />
        <PasswordField label="Confirm Partner password" value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={busy} />
        {error && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
        <PillButton type="submit" fullWidth disabled={busy}>
          {busy ? 'Saving\u2026' : 'Set Partner password'}
        </PillButton>
      </form>
    </LockCard>
  )
}

function EnterPassword({ onForgot }: { onForgot: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || password === '') return
    setBusy(true)
    setError(null)
    try {
      await partnerLockApi.unlock(password)
    } catch (err) {
      setError(lockErrorMessage(err, 'Could not unlock Partner.'))
      setPassword('')
      setBusy(false)
    }
  }

  return (
    <LockCard title="Enter your Partner password">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <PasswordField label="Partner password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus disabled={busy} />
        {error && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
        <PillButton type="submit" fullWidth disabled={busy || password === ''}>
          {busy ? 'Unlocking\u2026' : 'Unlock'}
        </PillButton>
      </form>
      <button
        type="button"
        onClick={onForgot}
        className="inline-flex min-h-11 items-center justify-center self-start rounded-full px-2 font-label-lg text-label-lg text-secondary underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        Forgot password?
      </button>
    </LockCard>
  )
}

function ForgotPassword({ onBack }: { onBack: () => void }) {
  const [account, setAccount] = useState('')
  const [next, setNext] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)

  const review = (e: FormEvent) => {
    e.preventDefault()
    if (account === '') return setError('Enter your account password.')
    const rule = passwordRuleError(next)
    if (rule) return setError(rule)
    setError(null)
    setConfirming(true)
  }

  const reset = async () => {
    setBusy(true)
    setDialogError(null)
    try {
      await partnerLockApi.reset(account, next)
    } catch (err) {
      setDialogError(lockErrorMessage(err, 'Your Partner password was not reset.'))
      setBusy(false)
    }
  }

  return (
    <LockCard
      title="Reset your Partner password"
      intro="Resetting with your account password deletes all messages, photos and audio with your partner, so nobody who only knows the account password can read them. The link and your sharing choices stay."
    >
      <form onSubmit={review} className="flex flex-col gap-3" noValidate>
        <PasswordField label="Account password" value={account} onChange={setAccount} autoComplete="current-password" autoFocus />
        <PasswordField
          label="New Partner password"
          value={next}
          onChange={setNext}
          autoComplete="new-password"
          hint="Use 4 to 64 characters. It must be different from your account password."
        />
        {error && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
        <PillButton type="submit" fullWidth>
          Reset Partner password
        </PillButton>
      </form>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 items-center justify-center self-start rounded-full px-2 font-label-lg text-label-lg text-secondary underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        Back to enter password
      </button>
      {confirming && (
        <CareDialog
          title="Delete all messages and reset?"
          description="All messages, photos and audio with your partner will be deleted. This cannot be undone."
          dialogRole="alertdialog"
          onClose={() => setConfirming(false)}
          pending={busy}
          error={dialogError}
          showCloseButton={false}
          actions={
            <>
              <PillButton variant="ghost" disabled={busy} onClick={() => setConfirming(false)} data-care-dialog-initial-focus>
                Keep my messages
              </PillButton>
              <PillButton variant="dark" disabled={busy} onClick={() => void reset()}>
                {busy ? 'Resetting\u2026' : 'Delete messages and reset'}
              </PillButton>
            </>
          }
        >
          <p className="font-body-md text-body-md text-on-surface-variant">Your link and sharing choices are kept.</p>
        </CareDialog>
      )}
    </LockCard>
  )
}
