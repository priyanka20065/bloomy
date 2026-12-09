import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ApiError } from '../../lib/api'
import { cn } from '../../lib/cn'
import { filesApi } from '../../lib/filesApi'
import { MESSAGE_MAX, POLL_MS, mergeMessages, partnerApi, type PartnerMessage } from '../../lib/partner'
import {
  BUBBLE_MINE,
  BUBBLE_THEIRS,
  DEFAULT_THEME,
  MAX_UPLOAD_BYTES,
  mediaErrorMessage,
  preparePhoto,
  themeById,
  themeStyle,
} from '../../lib/partnerMedia'
import { extensionFor } from '../../lib/speech'
import { Card, PillButton } from '../ui'
import { ClipPlayer, PartnerClip } from './PartnerClip'
import { PartnerClipRecorder } from './PartnerClipRecorder'
import { PartnerPhoto } from './PartnerPhoto'
import { ThemePicker } from './ThemePicker'

interface Props {
  name: string
  /** Called once incoming messages have been marked read. */
  onRead?: () => void
  /** The caller's own background theme id. */
  theme?: string
}

/** A photo or audio clip waiting to be sent. Held in memory only. */
interface Draft {
  kind: 'photo' | 'audio'
  blob: Blob
  fileName: string
  previewUrl: string
  durationSec?: number
  /** Set once the upload succeeded, so a failed send does not upload the file twice. */
  uploadedId?: string
}

const timeOf = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/**
 * Messages with the partner: text, photos and audio clips. Online only: nothing is queued or stored
 * on the device. The list refreshes every 10 seconds while the page is visible, and incoming
 * messages are marked read.
 */
export function PartnerMessages({ name, onRead, theme: initialTheme }: Props) {
  const [messages, setMessages] = useState<PartnerMessage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState<'upload' | 'send' | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [recording, setRecording] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [theme, setTheme] = useState(initialTheme ?? DEFAULT_THEME)
  const [themeError, setThemeError] = useState<string | null>(null)
  const latest = useRef<string | undefined>(undefined)
  const listEnd = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const started = useRef(false)
  const cameraInput = useRef<HTMLInputElement>(null)
  const galleryInput = useRef<HTMLInputElement>(null)

  const markRead = useCallback(async () => {
    try {
      await partnerApi.markRead()
      if (alive.current) onRead?.()
    } catch {
      // The next poll tries again.
    }
  }, [onRead])

  const poll = useCallback(async () => {
    try {
      const incoming = await partnerApi.messages(latest.current)
      if (!alive.current) return
      setLoaded(true)
      setError(null)
      if (incoming.length > 0) {
        setMessages((l) => mergeMessages(l, incoming))
        latest.current = incoming[incoming.length - 1].createdAt
      }
      // The first load marks everything read; later polls only when something new came in.
      const first = !started.current
      started.current = true
      if (first || incoming.some((m) => !m.mine && m.readAt === null)) void markRead()
    } catch (e) {
      if (alive.current) {
        setLoaded(true)
        setError(e instanceof Error ? e.message : 'Could not load messages.')
      }
    }
  }, [markRead])

  useEffect(() => {
    alive.current = true
    void poll()
    const tick = () => {
      if (document.visibilityState === 'visible') void poll()
    }
    const id = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      alive.current = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [poll])

  useEffect(() => {
    listEnd.current?.scrollIntoView?.({ block: 'end' })
  }, [messages.length])

  // Revoke the draft preview when it changes or the panel closes.
  useEffect(() => {
    const url = draft?.previewUrl ?? null
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [draft?.previewUrl])

  const setNewDraft = (d: Omit<Draft, 'previewUrl'>) => {
    setDraft({ ...d, previewUrl: URL.createObjectURL(d.blob) })
    setError(null)
  }

  const pickPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setPreparing(true)
    try {
      const { blob, name: fileName } = await preparePhoto(file)
      if (!alive.current) return
      if (blob.size > MAX_UPLOAD_BYTES) {
        setError('That photo is too large. The limit is 5 MB.')
        return
      }
      setNewDraft({ kind: 'photo', blob, fileName })
    } catch (err) {
      if (alive.current) setError(mediaErrorMessage(err, 'That photo could not be read.'))
    } finally {
      if (alive.current) setPreparing(false)
    }
  }

  const trimmed = text.trim()
  const remaining = MESSAGE_MAX - text.length
  const canSend = (trimmed !== '' || draft !== null) && sending === null && !recording && !preparing

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!canSend) return
    setError(null)
    let step: 'upload' | 'send' = 'upload'
    try {
      let attachment: { attachmentId: string; durationSec?: number } | undefined
      if (draft) {
        let id = draft.uploadedId
        if (!id) {
          setSending('upload')
          id = (await filesApi.upload(draft.blob, 'partner', draft.fileName)).id
          const uploaded = id
          setDraft((d) => (d ? { ...d, uploadedId: uploaded } : d))
        }
        attachment = { attachmentId: id, ...(draft.kind === 'audio' ? { durationSec: draft.durationSec } : {}) }
      }
      step = 'send'
      setSending('send')
      const saved = await partnerApi.send(trimmed, attachment)
      if (!alive.current) return
      setMessages((l) => mergeMessages(l, [saved]))
      latest.current = saved.createdAt
      setText('')
      setDraft(null)
    } catch (err) {
      if (!alive.current) return
      // The server refused the uploaded file (bad or already used), so the next try uploads it again.
      if (step === 'send' && err instanceof ApiError && (err.status === 400 || err.status === 409)) {
        setDraft((d) => (d ? { ...d, uploadedId: undefined } : d))
      }
      setError(mediaErrorMessage(err, 'Your message was not sent.'))
    } finally {
      if (alive.current) setSending(null)
    }
  }

  const chooseTheme = async (id: string) => {
    if (id === theme) return
    const before = theme
    setTheme(id)
    setThemeError(null)
    try {
      await partnerApi.saveTheme(id)
    } catch (err) {
      if (!alive.current) return
      setTheme(before)
      setThemeError(err instanceof Error ? err.message : 'Your background was not saved.')
    }
  }

  const who = (m: PartnerMessage) => (m.mine ? 'you' : name)
  const busy = sending !== null

  return (
    <Card as="section" aria-labelledby="partner-messages-heading" className="flex flex-col gap-3">
      <h2 id="partner-messages-heading" className="font-headline-sm text-headline-sm text-on-surface">
        Messages
      </h2>
      <div
        role="log"
        aria-live="polite"
        aria-label={`Messages with ${name}`}
        data-theme={theme}
        style={themeStyle(themeById(theme))}
        className="flex max-h-80 min-h-[6rem] flex-col gap-2 overflow-y-auto rounded-2xl p-2"
      >
        {loaded && messages.length === 0 && (
          <p className="self-start rounded-2xl bg-surface-container-lowest px-3 py-2 font-body-md text-body-md text-on-surface">No messages yet. Say hello.</p>
        )}
        {messages.map((m) => {
          const kind = m.kind ?? 'text'
          const caption = m.text.trim()
          return (
            <div key={m.id} data-kind={kind} className={cn('flex max-w-[85%] flex-col gap-1 rounded-2xl px-3 py-2', m.mine ? `self-end ${BUBBLE_MINE}` : `self-start ${BUBBLE_THEIRS}`)}>
              {kind === 'photo' && m.attachmentId && <PartnerPhoto id={m.attachmentId} alt={caption || `Photo from ${who(m)}`} />}
              {kind === 'audio' && m.attachmentId && <PartnerClip id={m.attachmentId} durationSec={m.durationSec ?? 0} />}
              {caption !== '' && <p className="whitespace-pre-wrap break-words font-body-md text-body-md">{m.text}</p>}
              <p className="font-body-sm text-body-sm">
                <span className="sr-only">{m.mine ? 'You, ' : `${name}, `}</span>
                {timeOf(m.createdAt)}
              </p>
            </div>
          )
        })}
        <div ref={listEnd} />
      </div>

      <details className="group">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-label-lg text-label-lg text-secondary">Background</summary>
        <div className="mt-2 flex flex-col gap-2">
          <ThemePicker value={theme} onChange={(id) => void chooseTheme(id)} />
          <p className="font-body-sm text-body-sm text-on-surface-variant">Only you see this background.</p>
          {themeError && (
            <p role="alert" className="font-body-sm text-body-sm text-error">
              {themeError}
            </p>
          )}
        </div>
      </details>

      <form onSubmit={(e) => void send(e)} className="flex flex-col gap-2">
        {draft && (
          <div className="flex items-center gap-3 rounded-2xl bg-surface-container-low p-2" data-testid="partner-draft">
            {draft.kind === 'photo' ? (
              <img src={draft.previewUrl} alt="Photo ready to send" className="h-16 w-16 rounded-xl object-cover" />
            ) : (
              <div className="min-w-0 flex-1">
                <ClipPlayer src={draft.previewUrl} durationSec={draft.durationSec ?? 0} />
              </div>
            )}
            <span className="min-w-0 flex-1 font-body-sm text-body-sm text-on-surface-variant">
              {draft.kind === 'photo' ? 'Photo ready to send' : 'Audio message ready to send'}
            </span>
            <PillButton variant="ghost" icon="close" disabled={busy} onClick={() => setDraft(null)}>
              Remove
            </PillButton>
          </div>
        )}
        {recording && (
          <PartnerClipRecorder
            onDone={(clip) => {
              setRecording(false)
              setNewDraft({ kind: 'audio', blob: clip.blob, fileName: `clip.${extensionFor(clip.mimeType)}`, durationSec: clip.durationSec })
            }}
            onCancel={() => setRecording(false)}
            onProblem={(m) => setError(m)}
          />
        )}
        <label htmlFor="partner-message-input" className="font-label-lg text-label-lg text-on-surface">
          {draft ? `Caption for ${name} (optional)` : `Message to ${name}`}
        </label>
        <textarea
          id="partner-message-input"
          rows={2}
          value={text}
          maxLength={MESSAGE_MAX}
          onChange={(e) => setText(e.target.value)}
          aria-describedby="partner-message-count"
          className="w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
        />
        <input ref={cameraInput} type="file" accept="image/*" capture="environment" aria-label="Take a photo" className="hidden" tabIndex={-1} onChange={(e) => void pickPhoto(e)} />
        <input ref={galleryInput} type="file" accept="image/*" aria-label="Choose a photo from your gallery" className="hidden" tabIndex={-1} onChange={(e) => void pickPhoto(e)} />
        <div className="flex flex-wrap items-center gap-2">
          <PillButton variant="compactWhite" icon="photo_camera" disabled={busy || recording || preparing || draft !== null} onClick={() => cameraInput.current?.click()}>
            Take photo
          </PillButton>
          <PillButton variant="compactWhite" icon="image" disabled={busy || recording || preparing || draft !== null} onClick={() => galleryInput.current?.click()}>
            Gallery
          </PillButton>
          <PillButton variant="compactWhite" icon="mic" disabled={busy || recording || preparing || draft !== null} onClick={() => setRecording(true)}>
            Record audio
          </PillButton>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span id="partner-message-count" className="font-body-sm text-body-sm text-on-surface-variant">
            {remaining} characters left
          </span>
          <PillButton type="submit" variant="compact" disabled={!canSend}>
            {sending === 'upload' ? 'Uploading…' : sending === 'send' ? 'Sending…' : 'Send'}
          </PillButton>
        </div>
        {preparing && (
          <p role="status" className="font-body-sm text-body-sm text-on-surface-variant">
            Getting your photo ready…
          </p>
        )}
        {error && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
      </form>
    </Card>
  )
}
