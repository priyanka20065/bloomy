import { useEffect, useId, useRef, useState } from 'react'
import {
  CHECKING_AVAILABILITY,
  EMPTY_CHAT_TEXT,
  LOADING_CHATS,
  MESSAGES_LABEL,
  NEW_CHAT_LABEL,
  PENDING_TEXT,
  REPLY_ANNOUNCEMENT_PREFIX,
  RETRY_LABEL,
  SWITCHER_LABEL,
  UNAVAILABLE_TITLE,
} from '../../lib/companionCopy'
import { titleFrom, type ChatMessage, type Conversation } from '../../lib/conversation'
import { cn } from '../../lib/cn'
import { Icon, LoadingState, PillButton } from '../ui'
import { AssistantUnavailable } from './AssistantUnavailable'
import { ChatComposer } from './ChatComposer'
import { ChatContextNotice } from './ChatContextNotice'
import { SafetyNotice } from './SafetyNotice'

/**
 * Presentational Chat_Screen conversation (Requirements 4.1, 4.3, 4.5–4.11, 13.1, 13.2, 15, 16.1).
 * Props only: the page composes it with `useChat`. Every bubble comes from `messages`; the component
 * never creates reply text, so nothing fabricated can render while chat is unavailable.
 */
export interface ChatConversationProps {
  messages: readonly ChatMessage[]
  conversations: readonly Conversation[]
  activeId: string | null
  /** Status_API result; `null` while the status loads. */
  available: boolean | null
  /** Set by the hook after an `ai_disabled` reply even when the status said available. */
  unavailable?: boolean
  loading?: boolean
  pending: boolean
  error: string | null
  /** Receives trimmed text; the composer clears only when this resolves to `true`. */
  onSend: (text: string) => Promise<boolean> | boolean
  onRetry?: () => void
  onOpen: (id: string) => void
  onNew: () => void
  draft?: string
  onDraftChange?: (text: string) => void
}

export function conversationLabel(conversation: Conversation): string {
  const title = conversation.title?.trim()
  if (title) return title
  const firstUser = conversation.messages.find((m) => m.role === 'user')
  return firstUser ? titleFrom(firstUser.text) : NEW_CHAT_LABEL
}

const timeLabel = (at: string): string | null => {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const mine = message.role === 'user'
  const time = timeLabel(message.at)
  return (
    <li className={cn('flex min-w-0 flex-col gap-1', mine ? 'items-end' : 'items-start')}>
      <span className="px-2 font-label-sm text-label-sm text-secondary">
        {mine ? 'You' : 'Bunny'}
        <span className="sr-only"> said</span>
      </span>
      <div
        className={cn(
          'min-w-0 max-w-[85%] rounded-3xl px-4 py-3',
          mine
            ? 'rounded-br-md bg-primary-container text-on-primary-container shadow-glow-sm'
            : 'rounded-bl-md bg-surface-container-lowest text-on-surface shadow-glow',
        )}
      >
        <p className="whitespace-pre-wrap break-words font-body-md text-body-md [overflow-wrap:anywhere]">
          {message.text}
        </p>
      </div>
      {time && (
        <time dateTime={message.at} className="px-2 font-body-sm text-body-sm text-on-surface-variant">
          {time}
        </time>
      )}
    </li>
  )
}

function ConversationSwitcher({
  conversations,
  activeId,
  disabled,
  onOpen,
  onNew,
}: Pick<ChatConversationProps, 'conversations' | 'activeId' | 'onOpen' | 'onNew'> & { disabled: boolean }) {
  const id = useId()
  const known = conversations.some((c) => c.id === activeId)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {conversations.length > 0 && (
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <label htmlFor={id} className="font-label-lg text-label-lg text-on-surface">
            {SWITCHER_LABEL}
          </label>
          <select
            id={id}
            value={known ? (activeId as string) : ''}
            disabled={disabled}
            onChange={(event) => event.target.value && onOpen(event.target.value)}
            className="min-h-11 min-w-0 flex-1 truncate rounded-full border border-hairline bg-surface-container-lowest px-4 font-body-md text-body-md text-on-surface disabled:opacity-60"
          >
            {!known && <option value="">{NEW_CHAT_LABEL}</option>}
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {conversationLabel(c)}
              </option>
            ))}
          </select>
        </div>
      )}
      <PillButton variant="secondary" icon="add" className="min-h-11" disabled={disabled} onClick={onNew}>
        {NEW_CHAT_LABEL}
      </PillButton>
    </div>
  )
}

/** Announces a reply only when exactly one assistant message is appended to the list already shown. */
function useReplyAnnouncement(messages: readonly ChatMessage[]): string {
  const [note, setNote] = useState('')
  const previous = useRef<{ length: number; lastMid: string | null } | null>(null)
  useEffect(() => {
    const prev = previous.current
    const last = messages[messages.length - 1]
    // The same messages re-derived (e.g. once the conversation is saved) keep the current announcement.
    if (prev !== null && prev.length === messages.length && prev.lastMid === (last?.mid ?? null)) return
    const appendedReply =
      prev !== null &&
      prev.length > 0 &&
      messages.length === prev.length + 1 &&
      messages[messages.length - 2]?.mid === prev.lastMid &&
      last?.role === 'assistant'
    setNote(appendedReply ? `${REPLY_ANNOUNCEMENT_PREFIX} ${last.text}` : '')
    previous.current = { length: messages.length, lastMid: last?.mid ?? null }
  }, [messages])
  return note
}

export function ChatConversation({
  messages,
  conversations,
  activeId,
  available,
  unavailable = false,
  loading = false,
  pending,
  error,
  onSend,
  onRetry,
  onOpen,
  onNew,
  draft,
  onDraftChange,
}: ChatConversationProps) {
  const isUnavailable = available === false || unavailable
  const canSend = available === true && !unavailable
  const list = useRef<HTMLDivElement>(null)
  const reply = useReplyAnnouncement(messages)

  // Keep the newest message in view without moving keyboard focus (Requirement 4.11).
  useEffect(() => {
    const el = list.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, pending])

  const announcement = pending ? PENDING_TEXT : error ? error : isUnavailable ? UNAVAILABLE_TITLE : reply

  return (
    <section aria-label="Chat with Bunny" className="flex min-w-0 flex-col gap-space-md">
      <ConversationSwitcher
        conversations={conversations}
        activeId={activeId}
        disabled={pending}
        onOpen={onOpen}
        onNew={onNew}
      />
      <SafetyNotice />
      <ChatContextNotice />
      <div
        ref={list}
        role="region"
        aria-label={MESSAGES_LABEL}
        tabIndex={0}
        className="flex max-h-[min(60vh,36rem)] min-h-48 min-w-0 flex-col gap-3 overflow-y-auto overflow-x-hidden rounded-3xl bg-surface-container-low p-4 shadow-glow-lg"
      >
        {loading ? (
          <LoadingState message={LOADING_CHATS} />
        ) : messages.length === 0 ? (
          <p className="m-auto max-w-sm break-words text-center font-body-md text-body-md text-on-surface-variant">
            {EMPTY_CHAT_TEXT}
          </p>
        ) : (
          <ol className="flex min-w-0 flex-col gap-3">
            {messages.map((m) => (
              <MessageBubble key={m.mid} message={m} />
            ))}
          </ol>
        )}
        {pending && (
          <p className="inline-flex items-center gap-2 self-start rounded-full bg-surface-container-lowest/90 px-3 py-1.5 font-label-md text-label-md text-primary shadow-sm">
            <span aria-hidden="true" className="flex gap-1">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary-container motion-reduce:animate-none" />
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
            </span>
            {PENDING_TEXT}
          </p>
        )}
      </div>
      {error && (
        <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-3xl bg-error-container px-4 py-3 text-on-error-container">
          <Icon name="error" className="text-[20px]" />
          <p className="min-w-0 flex-1 break-words font-body-md text-body-md">{error}</p>
          {onRetry && (
            <PillButton variant="dark" className="min-h-11" onClick={onRetry} disabled={pending}>
              {RETRY_LABEL}
            </PillButton>
          )}
        </div>
      )}
      {isUnavailable && <AssistantUnavailable />}
      <ChatComposer
        canSend={canSend}
        pending={pending}
        onSend={onSend}
        draft={draft}
        onDraftChange={onDraftChange}
        note={available === null && !unavailable ? CHECKING_AVAILABILITY : null}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}
