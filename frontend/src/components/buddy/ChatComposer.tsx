import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { COMPOSER_HINT, COMPOSER_LABEL, SEND_LABEL } from '../../lib/companionCopy'
import { MAX_MESSAGE_CHARS } from '../../lib/conversation'
import { cn } from '../../lib/cn'
import { Icon } from '../ui'

export interface ChatComposerProps {
  /** False while chat is unavailable or its status is still unknown; the text stays editable. */
  canSend: boolean
  /** A Chat_API request is in flight; duplicate submission is blocked (Requirement 4.3). */
  pending: boolean
  /** Receives the trimmed text. The draft clears only when this resolves to `true`. */
  onSend: (text: string) => Promise<boolean> | boolean
  /** Optional controlled draft; when omitted the composer keeps its own draft. */
  draft?: string
  onDraftChange?: (text: string) => void
  /** Extra instruction tied to the textarea, such as the availability check. */
  note?: string | null
}

/**
 * Labelled pill composer. Enter sends, Shift+Enter adds a new line, at most 4000 characters with a counter.
 * The textarea is never disabled, so focus never drops to the page while a reply is pending (Requirement 4.11).
 */
export function ChatComposer({ canSend, pending, onSend, draft, onDraftChange, note }: ChatComposerProps) {
  const id = useId()
  const [ownDraft, setOwnDraft] = useState('')
  const value = draft ?? ownDraft
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  }, [value])
  const inFlight = useRef(false)
  const textarea = useRef<HTMLTextAreaElement>(null)

  const setValue = (text: string) => {
    if (draft === undefined) setOwnDraft(text)
    onDraftChange?.(text)
  }
  const text = value.trim()
  const blocked = !canSend || pending || text.length === 0

  const submit = async () => {
    textarea.current?.focus()
    if (blocked || inFlight.current) return
    inFlight.current = true
    try {
      const sent = await onSend(text)
      // Keep anything typed after submitting; clear only the text that was sent.
      if (sent === true && latest.current.trim() === text) setValue('')
    } catch {
      // The owner reports failures; the typed text is kept for a retry.
    } finally {
      inFlight.current = false
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit()
  }

  const describedBy = [`${id}-hint`, `${id}-count`, note ? `${id}-note` : null].filter(Boolean).join(' ')
  return (
    <form onSubmit={onSubmit} className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-input`} className="sr-only">
        {COMPOSER_LABEL}
      </label>
      <div className="flex min-w-0 items-end gap-2 rounded-3xl border border-hairline bg-surface-container-lowest p-2 shadow-glow focus-within:shadow-ring">
        <textarea
          ref={textarea}
          id={`${id}-input`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_MESSAGE_CHARS}
          rows={2}
          placeholder={COMPOSER_LABEL}
          aria-describedby={describedBy}
          className="max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-2xl bg-transparent px-3 py-2 font-body-md text-body-md text-on-surface placeholder:text-outline"
        />
        <button
          type="submit"
          aria-label={SEND_LABEL}
          disabled={blocked}
          className={cn(
            'inline-flex min-h-11 min-w-11 flex-shrink-0 items-center justify-center rounded-full bg-primary text-on-primary shadow-sm transition-transform',
            'active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100',
          )}
        >
          <Icon name="send" className="text-[20px]" />
        </button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 px-3 font-body-sm text-body-sm text-on-surface-variant">
        <span id={`${id}-hint`}>{COMPOSER_HINT}</span>
        <span id={`${id}-count`}>
          {value.length} / {MAX_MESSAGE_CHARS}
          <span className="sr-only"> characters</span>
        </span>
      </div>
      {note && (
        <p id={`${id}-note`} className="break-words px-3 font-body-sm text-body-sm text-on-surface-variant">
          {note}
        </p>
      )}
    </form>
  )
}
