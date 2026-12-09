import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { cn } from '../../lib/cn'
import { MESSAGE_MAX, POLL_MS, mergeMessages, partnerApi, type PartnerMessage } from '../../lib/partner'
import { Card, PillButton } from '../ui'

interface Props {
  name: string
  /** Called once incoming messages have been marked read. */
  onRead?: () => void
}

const timeOf = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/**
 * Messages with the partner. Online only: nothing is queued or stored on the device. The list
 * refreshes every 10 seconds while the page is visible, and incoming messages are marked read.
 */
export function PartnerMessages({ name, onRead }: Props) {
  const [messages, setMessages] = useState<PartnerMessage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const latest = useRef<string | undefined>(undefined)
  const listEnd = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const started = useRef(false)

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

  const trimmed = text.trim()
  const remaining = MESSAGE_MAX - text.length
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!trimmed || sending) return
    setSending(true)
    setError(null)
    try {
      const saved = await partnerApi.send(trimmed)
      setMessages((l) => mergeMessages(l, [saved]))
      latest.current = saved.createdAt
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your message was not sent.')
    } finally {
      setSending(false)
    }
  }

  return (
    <Card as="section" aria-labelledby="partner-messages-heading" className="flex flex-col gap-3">
      <h2 id="partner-messages-heading" className="font-headline-sm text-headline-sm text-on-surface">
        Messages
      </h2>
      <div role="log" aria-live="polite" aria-label={`Messages with ${name}`} className="flex max-h-80 min-h-[6rem] flex-col gap-2 overflow-y-auto">
        {loaded && messages.length === 0 && <p className="font-body-md text-body-md text-on-surface-variant">No messages yet. Say hello.</p>}
        {messages.map((m) => (
          <div key={m.id} className={cn('flex max-w-[85%] flex-col rounded-2xl px-3 py-2', m.mine ? 'self-end bg-primary-container text-on-primary-container' : 'self-start bg-surface-container-low text-on-surface')}>
            <p className="whitespace-pre-wrap break-words font-body-md text-body-md">{m.text}</p>
            <p className="mt-0.5 font-body-sm text-body-sm opacity-70">
              <span className="sr-only">{m.mine ? 'You, ' : `${name}, `}</span>
              {timeOf(m.createdAt)}
            </p>
          </div>
        ))}
        <div ref={listEnd} />
      </div>
      <form onSubmit={(e) => void send(e)} className="flex flex-col gap-2">
        <label htmlFor="partner-message-input" className="font-label-lg text-label-lg text-on-surface">
          Message to {name}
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
        <div className="flex items-center justify-between gap-3">
          <span id="partner-message-count" className="font-body-sm text-body-sm text-on-surface-variant">
            {remaining} characters left
          </span>
          <PillButton type="submit" variant="compact" disabled={!trimmed || sending}>
            {sending ? 'Sending…' : 'Send'}
          </PillButton>
        </div>
        {error && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
      </form>
    </Card>
  )
}
