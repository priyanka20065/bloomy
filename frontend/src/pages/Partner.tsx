/** Partner at /life/partner: link with one partner, choose what to share, see what they share, send messages. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CareDialog } from '../components/care/CareDialog'
import { InvitePanel } from '../components/partner/InvitePanel'
import { PartnerMessages } from '../components/partner/PartnerMessages'
import { PartnerToday } from '../components/partner/PartnerToday'
import { ShareSwitches } from '../components/partner/ShareSwitches'
import { Card, ErrorState, PillButton, Skeleton } from '../components/ui'
import { useCycleFeatures } from '../lib/hooks/useCycleFeatures'
import { partnerApi, withShare, type Invite, type PartnerState, type ShareKey } from '../lib/partner'

type Linked = Extract<PartnerState, { linked: true }>

export function Partner() {
  const showCycle = useCycleFeatures()
  const [state, setState] = useState<PartnerState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkError, setUnlinkError] = useState<string | null>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    setError(null)
    try {
      const s = await partnerApi.get()
      if (alive.current) setState(s)
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'Something went wrong')
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [load])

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

  const unlink = async () => {
    setUnlinking(true)
    setUnlinkError(null)
    try {
      await partnerApi.unlink()
      setConfirming(false)
      setState({ linked: false })
    } catch (e) {
      setUnlinkError(e instanceof Error ? e.message : 'Could not unlink.')
    } finally {
      setUnlinking(false)
    }
  }

  const header = (
    <div className="min-w-0">
      <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Partner</h2>
      <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Stay close, and share only what you choose.</p>
    </div>
  )

  if (error && !state) {
    return (
      <>
        {header}
        <ErrorState message="We could not load your partner details." onRetry={() => void load()} />
      </>
    )
  }
  if (!state) {
    return (
      <>
        {header}
        <Card role="status" aria-label="Loading partner" className="flex flex-col gap-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-14 w-full" />
        </Card>
      </>
    )
  }

  if (!state.linked) {
    return (
      <>
        {header}
        <InvitePanel
          invite={state.invite}
          onInvite={(invite: Invite) => setState({ linked: false, invite })}
          onLinked={(s) => setState(s)}
        />
      </>
    )
  }

  const name = state.partner.name
  return (
    <>
      {header}
      <p className="font-body-lg text-body-lg text-on-surface">
        Linked with <strong>{name}</strong>
      </p>
      <PartnerToday name={name} theirShare={state.theirShare} />
      <PartnerMessages name={name} theme={state.myTheme} />
      <ShareSwitches share={state.myShare} showCycle={showCycle} busy={saving} onChange={(k, on) => void changeShare(state, k, on)} />
      {shareError && (
        <p role="alert" className="font-body-sm text-body-sm text-error">
          {shareError}
        </p>
      )}
      <div>
        <PillButton variant="ghost" onClick={() => setConfirming(true)}>
          Unlink
        </PillButton>
      </div>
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
                {unlinking ? 'Unlinking…' : 'Unlink'}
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
