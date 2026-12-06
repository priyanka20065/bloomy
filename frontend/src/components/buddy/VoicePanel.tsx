import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  VOICE_CAPTIONS_LABEL,
  VOICE_DRAFT_HINT,
  VOICE_DRAFT_LABEL,
  VOICE_ERROR_BLOCKED,
  VOICE_ERROR_FAILED,
  VOICE_IDLE,
  VOICE_LISTENING,
  VOICE_SEND_LABEL,
  VOICE_START_LABEL,
  VOICE_STOP_LABEL,
  VOICE_UNSUPPORTED,
} from '../../lib/companionCopy'
import { MAX_MESSAGE_CHARS } from '../../lib/conversation'
import { cn } from '../../lib/cn'
import { createLiveTranscriber, supportsLiveTranscription, type LiveTranscriber } from '../../lib/speech'
import { Icon } from '../ui'

export interface VoicePanelProps {
  /** Receives the reviewed, trimmed text. The draft clears only when this resolves to `true`. */
  onConfirm: (text: string) => Promise<boolean> | boolean
  /** False while chat is unavailable or its status is unknown; dictation and typing still work. Default true. */
  canSend?: boolean
  /** A Chat_API request is in flight; sending is blocked. Default false. */
  pending?: boolean
  /** Browser_Speech language, e.g. 'en-IN'. Default 'en-IN'. */
  lang?: string
  /** Extra instruction tied to the textarea, such as the availability check. */
  note?: string | null
}

type MicError = 'blocked' | 'failed'
const BLOCKED_CODES = new Set(['not-allowed', 'service-not-allowed'])

const join = (prefix: string, heard: string) => [prefix, heard.trim()].filter(Boolean).join(' ').slice(0, MAX_MESSAGE_CHARS)

/**
 * Voice input for the Voice Assistant (Requirement 5). Browser_Speech is feature-detected at runtime and the
 * microphone is only requested when the user presses the mic control. Dictated text lands in an editable draft
 * the user reviews; only the Send button passes it on. No audio is recorded or stored: there is no MediaRecorder.
 */
export function VoicePanel({ onConfirm, canSend = true, pending = false, lang = 'en-IN', note }: VoicePanelProps) {
  const id = useId()
  const [supported] = useState(supportsLiveTranscription)
  const [draft, setDraft] = useState('')
  const [captions, setCaptions] = useState('')
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<MicError | null>(null)
  const transcriber = useRef<LiveTranscriber | null>(null)
  const prefix = useRef('')
  const latest = useRef(draft)
  const inFlight = useRef(false)
  const alive = useRef(true)

  useEffect(() => {
    latest.current = draft
  }, [draft])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      transcriber.current?.dispose()
      transcriber.current = null
    }
  }, [])

  const start = () => {
    if (!supported || transcriber.current) return
    setError(null)
    setCaptions('')
    prefix.current = latest.current.trim()
    const t = createLiveTranscriber(
      lang,
      (heard) => {
        if (transcriber.current !== t) return
        setCaptions(heard)
        setDraft(join(prefix.current, heard))
      },
      (code) => {
        if (transcriber.current !== t) return
        const heard = t.text()
        t.dispose()
        transcriber.current = null
        setDraft(join(prefix.current, heard))
        setListening(false)
        setError(BLOCKED_CODES.has(code) ? 'blocked' : 'failed')
      },
    )
    transcriber.current = t
    if (!t.start()) {
      t.dispose()
      transcriber.current = null
      setError('failed')
      return
    }
    setListening(true)
  }

  /** Stops listening, keeps what was heard in the draft, and returns the draft. */
  const stop = (): string => {
    const t = transcriber.current
    if (!t) return latest.current
    transcriber.current = null
    const heard = t.stop()
    t.dispose()
    const next = join(prefix.current, heard)
    latest.current = next
    setDraft(next)
    setCaptions(heard)
    setListening(false)
    return next
  }

  /** Editing the draft is reviewing it: listening stops and the edited text is kept as is. */
  const edit = (text: string) => {
    const t = transcriber.current
    if (t) {
      transcriber.current = null
      t.dispose()
      setListening(false)
    }
    latest.current = text
    setDraft(text)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (inFlight.current) return
    const text = stop().trim()
    if (!canSend || pending || text.length === 0) return
    inFlight.current = true
    try {
      const sent = await onConfirm(text)
      if (sent === true && alive.current && latest.current.trim() === text) {
        setDraft('')
        setCaptions('')
      }
    } catch {
      // The owner reports failures; the reviewed text is kept for a retry.
    } finally {
      inFlight.current = false
    }
  }

  const blocked = !canSend || pending || draft.trim().length === 0
  const describedBy = [`${id}-hint`, supported ? null : `${id}-unsupported`, error ? `${id}-error` : null, note ? `${id}-note` : null]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="flex min-w-0 flex-col items-center gap-4 text-center">
      {supported ? (
        <>
          <button
            type="button"
            aria-pressed={listening}
            aria-label={listening ? VOICE_STOP_LABEL : VOICE_START_LABEL}
            onClick={() => (listening ? stop() : start())}
            className={cn(
              'flex h-24 w-24 items-center justify-center rounded-full border border-white/60 shadow-glow-lg transition-transform',
              'active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100',
              listening ? 'bg-primary text-on-primary' : 'bg-primary-container text-on-primary-container',
            )}
          >
            <Icon name={listening ? 'stop' : 'mic'} filled className="text-[44px]" />
          </button>
          <p role="status" className="flex items-center gap-2 font-label-lg text-label-lg text-on-surface-variant">
            <span
              aria-hidden="true"
              data-voice-indicator={listening ? 'listening' : 'idle'}
              className={cn('inline-block h-3 w-3 rounded-full', listening ? 'bg-primary motion-safe:animate-pulse' : 'bg-outline')}
            />
            {listening ? VOICE_LISTENING : VOICE_IDLE}
          </p>
          <div
            role="region"
            aria-label={VOICE_CAPTIONS_LABEL}
            className="w-full min-w-0 rounded-2xl bg-surface-container-low px-4 py-3 text-left"
          >
            <p aria-live="polite" className="min-h-6 break-words font-body-md text-body-md text-on-surface">
              {captions}
            </p>
          </div>
        </>
      ) : (
        <p id={`${id}-unsupported`} className="break-words font-body-md text-body-md text-on-surface-variant">
          {VOICE_UNSUPPORTED}
        </p>
      )}

      <p id={`${id}-error`} aria-live="polite" className="break-words font-body-sm text-body-sm text-on-surface-variant empty:hidden">
        {error === 'blocked' ? VOICE_ERROR_BLOCKED : error === 'failed' ? VOICE_ERROR_FAILED : ''}
      </p>

      <form onSubmit={(event) => void onSubmit(event)} className="flex w-full min-w-0 flex-col gap-1 text-left">
        <label htmlFor={`${id}-input`} className="px-3 font-label-lg text-label-lg text-on-surface">
          {VOICE_DRAFT_LABEL}
        </label>
        <div className="flex min-w-0 items-end gap-2 rounded-3xl border border-hairline bg-surface-container-lowest p-2 shadow-glow focus-within:shadow-ring">
          <textarea
            id={`${id}-input`}
            value={draft}
            onChange={(event) => edit(event.target.value)}
            maxLength={MAX_MESSAGE_CHARS}
            rows={3}
            aria-describedby={describedBy}
            className="max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-2xl bg-transparent px-3 py-2 font-body-md text-body-md text-on-surface placeholder:text-outline"
          />
          <button
            type="submit"
            disabled={blocked}
            className={cn(
              'inline-flex min-h-11 min-w-11 flex-shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-4 text-on-primary shadow-sm transition-transform',
              'active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100',
            )}
          >
            <Icon name="send" className="text-[20px]" />
            <span className="font-label-lg text-label-lg">{VOICE_SEND_LABEL}</span>
          </button>
        </div>
        <p id={`${id}-hint`} className="break-words px-3 font-body-sm text-body-sm text-on-surface-variant">
          {VOICE_DRAFT_HINT}
        </p>
        {note && (
          <p id={`${id}-note`} className="break-words px-3 font-body-sm text-body-sm text-on-surface-variant">
            {note}
          </p>
        )}
      </form>
    </div>
  )
}
