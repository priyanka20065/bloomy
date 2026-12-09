import { useState, type FormEvent } from 'react'
import { partnerApi, type Invite, type PartnerState } from '../../lib/partner'
import { Card, PillButton, TextInput } from '../ui'

interface Props {
  invite: Invite | undefined
  onInvite: (invite: Invite) => void
  onLinked: (state: PartnerState) => void
}

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)

function expiryText(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `Expires ${d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
}

/** Not linked yet: show or create my invite code, or enter my partner's code. */
export function InvitePanel({ invite, onInvite, onLinked }: Props) {
  const [busy, setBusy] = useState(false)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [accepting, setAccepting] = useState(false)
  const [acceptError, setAcceptError] = useState<string | undefined>()
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const create = async () => {
    setBusy(true)
    setInviteError(null)
    setNote(null)
    try {
      onInvite(await partnerApi.invite())
    } catch (e) {
      setInviteError(message(e, 'Could not create a code.'))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(invite.code)
      setNote('Code copied.')
    } catch {
      setNote('Copying is not available here. Select the code and copy it.')
    }
  }

  const share = async () => {
    if (!invite) return
    try {
      await navigator.share({ title: 'Bloomly', text: `Link with me on Bloomly. My code is ${invite.code}` })
    } catch {
      // Closing the share sheet is not an error.
    }
  }

  const accept = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = code.trim()
    if (!trimmed) {
      setAcceptError('Enter the code your partner gave you.')
      return
    }
    setAccepting(true)
    setAcceptError(undefined)
    try {
      onLinked(await partnerApi.accept(trimmed))
    } catch (err) {
      setAcceptError(message(err, 'Could not link with that code.'))
    } finally {
      setAccepting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card as="section" aria-labelledby="partner-invite-heading" className="flex flex-col gap-3">
        <h2 id="partner-invite-heading" className="font-headline-sm text-headline-sm text-on-surface">
          Invite your partner
        </h2>
        {invite ? (
          <>
            <p aria-label="Your invite code" className="select-all font-display-lg-mobile text-display-lg-mobile tracking-widest text-on-surface">
              {invite.code}
            </p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{expiryText(invite.expiresAt)}</p>
            <div className="flex flex-wrap gap-2">
              <PillButton variant="compact" icon="content_copy" onClick={() => void copy()}>
                Copy code
              </PillButton>
              {canShare && (
                <PillButton variant="compactWhite" icon="ios_share" onClick={() => void share()}>
                  Share code
                </PillButton>
              )}
              <PillButton variant="compactWhite" disabled={busy} onClick={() => void create()}>
                New code
              </PillButton>
            </div>
          </>
        ) : (
          <PillButton variant="compact" disabled={busy} onClick={() => void create()} className="self-start">
            Get a code
          </PillButton>
        )}
        {note && (
          <p role="status" className="font-body-sm text-body-sm text-on-surface-variant">
            {note}
          </p>
        )}
        {inviteError && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {inviteError}
          </p>
        )}
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          Only what you switch on is shared. You can unlink any time.
        </p>
      </Card>
      <Card as="section" aria-labelledby="partner-accept-heading">
        <form onSubmit={(e) => void accept(e)} className="flex flex-col gap-3">
          <h2 id="partner-accept-heading" className="font-headline-sm text-headline-sm text-on-surface">
            Have a code?
          </h2>
          <TextInput
            label="Partner code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={16}
            error={acceptError}
          />
          <PillButton type="submit" variant="compact" disabled={accepting} className="self-start">
            {accepting ? 'Linking…' : 'Link up'}
          </PillButton>
        </form>
      </Card>
    </div>
  )
}
