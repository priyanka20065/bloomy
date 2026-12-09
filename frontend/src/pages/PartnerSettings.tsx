/** Partner settings at /life/partner/settings: what I share, background, password, lock now and unlink. */
import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { CareDialog } from '../components/care/CareDialog'
import { PasswordField, passwordRuleError } from '../components/partner/PasswordField'
import { ShareSwitches } from '../components/partner/ShareSwitches'
import { ThemePicker } from '../components/partner/ThemePicker'
import { Card, ErrorState, PillButton, Skeleton } from '../components/ui'
import { usePartnerState } from '../lib/hooks/usePartnerData'
import { useCycleFeatures } from '../lib/hooks/useCycleFeatures'
import { partnerApi, withShare, type PartnerState, type ShareKey } from '../lib/partner'
import { lockErrorMessage, partnerLockApi } from '../lib/partnerLock'
import { DEFAULT_THEME } from '../lib/partnerMedia'

type Linked = Extract<PartnerState, { linked: true }>

function ChangePasswordDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (current === '') return setError('Enter your current Partner password.')
    const rule = passwordRuleError(next)
    if (rule) return setError(rule)
    setBusy(true)
    setError(null)
    try {
      await partnerLockApi.change(current, next)
      onDone()
    } catch (err) {
      setError(lockErrorMessage(err, 'Your Partner password was not changed.'))
      setBusy(false)
    }
  }

  return (
    <CareDialog
      title="Change Partner password"
      description="Use 4 to 64 characters. It must be different from the password you use to sign in to the app."
      onClose={onClose}
      pending={busy}
      error={error}
      actions={
        <>
          <PillButton variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton type="submit" form="partner-change-password" variant="dark" disabled={busy}>
            {busy ? 'Saving\u2026' : 'Save password'}
          </PillButton>
        </>
      }
    >
      <form id="partner-change-password" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
        <PasswordField label="Current Partner password" value={current} onChange={setCurrent} autoComplete="current-password" disabled={busy} autoFocus />
        <PasswordField label="New Partner password" value={next} onChange={setNext} autoComplete="new-password" disabled={busy} />
      </form>
    </CareDialog>
  )
}

export function PartnerSettings() {
  const navigate = useNavigate()
  const showCycle = useCycleFeatures()
  const { state, setState, error, reload } = usePartnerState()
  const [saving, setSaving] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)
  const [theme, setTheme] = useState(DEFAULT_THEME)
  const [themeError, setThemeError] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkError, setUnlinkError] = useState<string | null>(null)

  const savedTheme = state !== null && state.linked ? state.myTheme : undefined
  useEffect(() => {
    if (savedTheme) setTheme(savedTheme)
  }, [savedTheme])

  const changeShare = async (linked: Linked, key: ShareKey, on: boolean) => {
    setSaving(true)
    setShareError(null)
    try {
      const myShare = await partnerApi.saveShare(withShare(linked.myShare, key, on))
      setState((s) => (s && s.linked ? { ...s, myShare } : s))
    } catch (e) {
      setShareError(e instanceof Error ? e.message : 'Your sharing choices were not saved.')
    } finally {
      setSaving(false)
    }
  }

  const chooseTheme = async (id: string) => {
    if (id === theme) return
    const before = theme
    setTheme(id)
    setThemeError(null)
    try {
      await partnerApi.saveTheme(id)
      setState((s) => (s && s.linked ? { ...s, myTheme: id } : s))
    } catch (e) {
      setTheme(before)
      setThemeError(e instanceof Error ? e.message : 'Your background was not saved.')
    }
  }

  const unlink = async () => {
    setUnlinking(true)
    setUnlinkError(null)
    try {
      await partnerApi.unlink()
      setConfirming(false)
      navigate('/life/partner', { replace: true })
    } catch (e) {
      setUnlinkError(e instanceof Error ? e.message : 'Could not unlink.')
    } finally {
      setUnlinking(false)
    }
  }

  if (error && !state) return <ErrorState message="We could not load your partner details." onRetry={() => void reload()} />
  if (!state) {
    return (
      <Card role="status" aria-label="Loading partner" className="flex flex-col gap-3">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-14 w-full" />
      </Card>
    )
  }
  if (!state.linked) return <Navigate to="/life/partner" replace />
  const name = state.partner.name

  return (
    <>
      <ShareSwitches share={state.myShare} showCycle={showCycle} busy={saving} onChange={(k, on) => void changeShare(state, k, on)} />
      {shareError && (
        <p role="alert" className="font-body-sm text-body-sm text-error">
          {shareError}
        </p>
      )}
      <Card as="section" aria-labelledby="partner-background-heading" className="flex flex-col gap-2">
        <h2 id="partner-background-heading" className="font-headline-sm text-headline-sm text-on-surface">
          Background
        </h2>
        <ThemePicker value={theme} onChange={(id) => void chooseTheme(id)} />
        <p className="font-body-sm text-body-sm text-on-surface-variant">Only you see this background in Messages.</p>
        {themeError && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {themeError}
          </p>
        )}
      </Card>
      <Card as="section" aria-labelledby="partner-password-heading" className="flex flex-col gap-3">
        <h2 id="partner-password-heading" className="font-headline-sm text-headline-sm text-on-surface">
          Partner password
        </h2>
        <p className="font-body-md text-body-md text-on-surface-variant">Partner asks for this password each time you open it.</p>
        <div className="flex flex-wrap gap-2">
          <PillButton variant="ghost" onClick={() => setChanging(true)}>
            Change Partner password
          </PillButton>
          <PillButton variant="ghost" icon="lock" onClick={() => void partnerLockApi.lock().catch(() => undefined)}>
            Lock now
          </PillButton>
        </div>
        {notice && (
          <p role="status" className="font-body-sm text-body-sm text-on-surface-variant">
            {notice}
          </p>
        )}
      </Card>
      <div>
        <PillButton variant="ghost" onClick={() => setConfirming(true)}>
          Unlink
        </PillButton>
      </div>
      {changing && (
        <ChangePasswordDialog
          onClose={() => setChanging(false)}
          onDone={() => {
            setChanging(false)
            setNotice('Your Partner password was changed.')
          }}
        />
      )}
      {confirming && (
        <CareDialog
          title={`Unlink from ${name}?`}
          description="This removes the link, both people's sharing choices and all messages between you. It cannot be undone."
          dialogRole="alertdialog"
          onClose={() => setConfirming(false)}
          pending={unlinking}
          error={unlinkError}
          showCloseButton={false}
          actions={
            <>
              <PillButton variant="ghost" disabled={unlinking} onClick={() => setConfirming(false)} data-care-dialog-initial-focus>
                Keep link
              </PillButton>
              <PillButton variant="dark" disabled={unlinking} onClick={() => void unlink()}>
                {unlinking ? 'Unlinking\u2026' : 'Unlink'}
              </PillButton>
            </>
          }
        >
          <p className="font-body-md text-body-md text-on-surface-variant">You can link again later with a new code.</p>
        </CareDialog>
      )}
    </>
  )
}
