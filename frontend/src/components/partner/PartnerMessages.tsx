import { Fragment, useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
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
import { dayLabel, messageDay } from '../../lib/partnerSummary'
import { extensionFor } from '../../lib/speech'
import { BunnyAvatar, Icon } from '../ui'
import { ClipPlayer, PartnerClip } from './PartnerClip'
import { PartnerClipRecorder } from './PartnerClipRecorder'
import { PartnerPhoto } from './PartnerPhoto'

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

/** Bubble tails are drawn with a clipped triangle that takes the bubble colour. */
const TAIL = 'relative before:absolute before:bottom-0 before:h-3 before:w-3 before:bg-inherit'
const TAIL_MINE = `${TAIL} rounded-br-md before:-right-[5px] before:[clip-path:polygon(0_0,0_100%,100%_100%)]`
const TAIL_THEIRS = `${TAIL} rounded-bl-md before:-left-[5px] before:[clip-path:polygon(100%_0,0_100%,100%_100%)]`

const ROUND_BUTTON =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none'

/**
 * The Messages screen body with the partner: header, themed message list and a composer at the bottom.
 * Text, photos and audio clips. Online only: nothing is queued or stored on the device. The list
 * refreshes every 10 seconds while the page is visible, and incoming messages are marked read.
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
  const [markerId, setMarkerId] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const theme = initialTheme ?? DEFAULT_THEME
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
        const firstUnread = incoming.find((m) => !m.mine && m.readAt === null)
        if (firstUnread) setMarkerId((id) => id ?? firstUnread.id)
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

  // Revoke the draft preview when it changes or the screen closes.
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

  const deliver = async () => {
    if (!canSend) return
    setError(null)
    setFailed(false)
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
      setFailed(true)
    } finally {
      if (alive.current) setSending(null)
    }
  }

  const send = (e: FormEvent) => {
    e.preventDefault()
    void deliver()
  }

  const who = (m: PartnerMessage) => (m.mine ? 'you' : name)
  const busy = sending !== null
  const attachDisabled = busy || recording || preparing || draft !== null
  const now = new Date()

  return (
    <div className="flex h-[calc(100dvh-4rem-env(safe-area-inset-top,0px))] min-h-0 flex-col bg-surface">
      <div className="flex flex-shrink-0 items-center gap-3 border-b border-hairline bg-surface-container-lowest px-margin py-2">
        <BunnyAvatar size="sm" alt="" />
        <h2 className="min-w-0 truncate font-headline-sm text-headline-sm text-on-surface">{name}</h2>
      </div>
      <div
        role="log"
        aria-live="polite"
        aria-label={`Messages with ${name}`}
        data-theme={theme}
        style={themeStyle(themeById(theme))}
        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-3"
      >
        {loaded && messages.length === 0 && (
          <p className="self-center rounded-2xl bg-surface-container-lowest px-4 py-2 font-body-md text-body-md text-on-surface">No messages yet. Say hello.</p>
        )}
        {messages.map((m, i) => {
          const kind = m.kind ?? 'text'
          const caption = m.text.trim()
          const day = messageDay(m.createdAt)
          const newDay = i === 0 || day !== messageDay(messages[i - 1].createdAt)
          return (
            <Fragment key={m.id}>
              {newDay && day !== '' && (
                <p className="my-1 self-center rounded-full bg-surface-container-lowest px-3 py-1 font-label-sm text-label-sm text-on-surface-variant">
                  {dayLabel(new Date(m.createdAt), now)}
                </p>
              )}
              {m.id === markerId && (
                <p className="my-1 self-center rounded-full bg-primary-container px-3 py-1 font-label-sm text-label-sm text-on-primary-container">New messages</p>
              )}
              <div
                data-kind={kind}
                className={cn(
                  'flex max-w-[85%] flex-col gap-1 rounded-2xl px-3 py-2 shadow-sm',
                  m.mine ? `self-end ${TAIL_MINE} ${BUBBLE_MINE}` : `self-start ${TAIL_THEIRS} ${BUBBLE_THEIRS}`,
                )}
              >
                {kind === 'photo' && m.attachmentId && <PartnerPhoto id={m.attachmentId} alt={caption || `Photo from ${who(m)}`} />}
                {kind === 'audio' && m.attachmentId && <PartnerClip id={m.attachmentId} durationSec={m.durationSec ?? 0} />}
                {caption !== '' && <p className="whitespace-pre-wrap break-words font-body-md text-body-md">{m.text}</p>}
                <p className="flex items-center justify-end gap-1 font-body-sm text-body-sm">
                  <span className="sr-only">{m.mine ? 'You, ' : `${name}, `}</span>
                  {timeOf(m.createdAt)}
                  {m.mine && (
                    <span data-testid={m.readAt ? 'tick-read' : 'tick-sent'} className="inline-flex">
                      <Icon name={m.readAt ? 'done_all' : 'done'} className="text-[16px]" />
                      <span className="sr-only">{m.readAt ? 'Read' : 'Sent'}</span>
                    </span>
                  )}
                </p>
              </div>
            </Fragment>
          )
        })}
        <div ref={listEnd} />
      </div>
      <form
        onSubmit={send}
        className="flex flex-shrink-0 flex-col gap-2 border-t border-hairline bg-surface-container-lowest px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]"
      >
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
            <button type="button" aria-label="Remove attachment" disabled={busy} onClick={() => setDraft(null)} className={ROUND_BUTTON}>
              <Icon name="close" className="text-[20px]" />
            </button>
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
        <input ref={cameraInput} type="file" accept="image/*" capture="environment" aria-label="Take a photo" className="hidden" tabIndex={-1} onChange={(e) => void pickPhoto(e)} />
        <input ref={galleryInput} type="file" accept="image/*" aria-label="Choose a photo from your gallery" className="hidden" tabIndex={-1} onChange={(e) => void pickPhoto(e)} />
        <div className="flex items-end gap-1">
          <button type="button" aria-label="Attach photo" disabled={attachDisabled} onClick={() => galleryInput.current?.click()} className={ROUND_BUTTON}>
            <Icon name="image" className="text-[22px]" />
          </button>
          <button type="button" aria-label="Take photo" disabled={attachDisabled} onClick={() => cameraInput.current?.click()} className={ROUND_BUTTON}>
            <Icon name="photo_camera" className="text-[22px]" />
          </button>
          <button type="button" aria-label="Record audio" disabled={attachDisabled} onClick={() => setRecording(true)} className={ROUND_BUTTON}>
            <Icon name="mic" className="text-[22px]" />
          </button>
          <div className="min-w-0 flex-1">
            <label htmlFor="partner-message-input" className="sr-only">
              {draft ? `Caption for ${name} (optional)` : `Message to ${name}`}
            </label>
            <textarea
              id="partner-message-input"
              rows={1}
              value={text}
              maxLength={MESSAGE_MAX}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && e.ctrlKey) {
                  e.preventDefault()
                  void deliver()
                }
              }}
              aria-describedby="partner-message-count"
              placeholder={draft ? 'Add a caption' : 'Write a message'}
              className="max-h-28 min-h-11 w-full resize-none rounded-3xl border border-hairline bg-surface px-4 py-2.5 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
            />
          </div>
          <button
            type="submit"
            aria-label={sending === null ? 'Send' : sending === 'upload' ? 'Uploading' : 'Sending'}
            disabled={!canSend}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-primary text-on-primary shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon name="send" className="text-[20px]" />
          </button>
        </div>
        <span id="partner-message-count" className={remaining <= 100 ? 'px-2 font-body-sm text-body-sm text-on-surface-variant' : 'sr-only'}>
          {remaining} characters left
        </span>
        {preparing && (
          <p role="status" className="font-body-sm text-body-sm text-on-surface-variant">
            Getting your photo ready{'\u2026'}
          </p>
        )}
        {error && (
          <div className="flex items-center justify-between gap-2">
            <p role="alert" className="min-w-0 font-body-sm text-body-sm text-error">
              {error}
            </p>
            {failed && (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => void deliver()}
                className="inline-flex min-h-11 flex-shrink-0 items-center rounded-full px-3 font-label-lg text-label-lg text-secondary underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
              >
                Try again
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  )
}
