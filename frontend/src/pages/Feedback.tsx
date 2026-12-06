/**
 * Send feedback at /settings/feedback. An optional 1-5 star rating (radio group) and a required
 * message of up to 2000 characters go to `POST /api/feedback`. The message stays in the field when
 * sending fails (Quiet_Error toast) and the form is cleared after success. Nothing is queued offline.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useToast } from '../components/ui/Toast'
import { api, ApiError } from '../lib/api'

export const FEEDBACK_MAX_LENGTH = 2000

export const FEEDBACK_COPY = Object.freeze({
  title: 'Send feedback',
  intro: 'Tell us what is working and what is not. Your message goes to the Bloomly team.',
  ratingLegend: 'How is Bloomly working for you? (optional)',
  clearRating: 'Clear rating',
  messageLabel: 'Your feedback',
  send: 'Send',
  sending: 'Sending',
  empty: 'Please write a message before sending.',
  success: 'Thank you. Your feedback was sent.',
  failure: 'We could not send your feedback. Your message is still here.',
  rateLimited: 'You have sent a lot of feedback recently. Please try again later.',
})

const SEND_BUTTON =
  'min-h-11 min-w-11 self-start rounded-full bg-primary px-space-lg font-label-lg text-label-lg text-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'
const CLEAR_BUTTON =
  'min-h-11 min-w-11 self-start rounded-full border border-current px-space-md font-label-lg text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const STARS = [1, 2, 3, 4, 5] as const

export function Feedback() {
  const toast = useToast()
  const [rating, setRating] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const mounted = useRef(true)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const remaining = FEEDBACK_MAX_LENGTH - message.length

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (pending) return
    const text = message.trim()
    if (text.length === 0) {
      setError(FEEDBACK_COPY.empty)
      textareaRef.current?.focus()
      return
    }
    setError('')
    setAnnouncement('')
    setPending(true)
    try {
      await api('/feedback', {
        method: 'POST',
        body: rating === null ? { message: text } : { rating, message: text },
      })
      if (!mounted.current) return
      setMessage('')
      setRating(null)
      setAnnouncement(FEEDBACK_COPY.success)
    } catch (err) {
      toast.show(err instanceof ApiError && err.status === 429 ? FEEDBACK_COPY.rateLimited : FEEDBACK_COPY.failure, 'error')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  return (
    <section aria-labelledby="feedback-heading" className="flex min-w-0 flex-col gap-space-lg">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id="feedback-heading"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          {FEEDBACK_COPY.title}
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{FEEDBACK_COPY.intro}</p>
      </div>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="flex min-w-0 flex-col gap-space-md">
        <fieldset className="flex min-w-0 flex-col gap-space-sm border-0 p-0">
          <legend className="mb-1 break-words font-label-lg text-label-lg text-on-surface">{FEEDBACK_COPY.ratingLegend}</legend>
          <div role="radiogroup" aria-label="Rating" className="flex flex-wrap gap-1">
            {STARS.map((n) => (
              <label
                key={n}
                className="relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-full has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
              >
                <input
                  type="radio"
                  name="feedback-rating"
                  value={n}
                  checked={rating === n}
                  onChange={() => setRating(n)}
                  aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden="true"
                  className={`text-3xl leading-none ${rating !== null && n <= rating ? 'text-primary' : 'text-on-surface-variant'}`}
                >
                  {rating !== null && n <= rating ? '\u2605' : '\u2606'}
                </span>
              </label>
            ))}
          </div>
          {rating !== null && (
            <button type="button" className={CLEAR_BUTTON} onClick={() => setRating(null)}>
              {FEEDBACK_COPY.clearRating}
            </button>
          )}
        </fieldset>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="feedback-message" className="font-label-lg text-label-lg text-on-surface">
            {FEEDBACK_COPY.messageLabel}
          </label>
          <textarea
            id="feedback-message"
            ref={textareaRef}
            value={message}
            maxLength={FEEDBACK_MAX_LENGTH}
            rows={6}
            onChange={(e) => {
              setMessage(e.target.value)
              if (error) setError('')
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'feedback-count feedback-error' : 'feedback-count'}
            className="w-full min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest p-space-md font-body-md text-body-md text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
          <p id="feedback-count" aria-live="polite" className="font-body-sm text-body-sm text-on-surface-variant">
            {remaining} {remaining === 1 ? 'character' : 'characters'} left
          </p>
          {error && (
            <p id="feedback-error" className="break-words font-body-md text-body-md text-error">
              {error}
            </p>
          )}
        </div>
        <button type="submit" disabled={pending} className={SEND_BUTTON}>
          {pending ? FEEDBACK_COPY.sending : FEEDBACK_COPY.send}
        </button>
      </form>
      <p role="status" aria-live="polite" aria-atomic="true" className="break-words font-body-md text-body-md text-on-surface">
        {announcement}
      </p>
    </section>
  )
}
