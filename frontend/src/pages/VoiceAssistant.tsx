import { AssistantUnavailable } from '../components/buddy/AssistantUnavailable'
import { ChatContextNotice } from '../components/buddy/ChatContextNotice'
import { SafetyNotice } from '../components/buddy/SafetyNotice'
import { VoicePanel } from '../components/buddy/VoicePanel'
import { BunnyAvatar, Icon, PillButton } from '../components/ui'
import { CHECKING_AVAILABILITY, PENDING_TEXT, RETRY_LABEL } from '../lib/companionCopy'
import type { ChatMessage } from '../lib/conversation'
import { CHAT_ERRORS, useChat } from '../lib/hooks/useChat'

/**
 * Voice_Assistant_Screen at /buddy/voice-assistant (Requirements 5.1, 5.5, 5.6, 13.3, 16.1). The Stitch
 * companion layout: a Bunny hero card with the voice panel as the mic focus, then the latest exchange.
 * A confirmed message goes through the same `useChat().send` path as the Chat_Screen, so nothing reaches
 * the Chat_API while chat is unavailable. The header title and back button come from `headerFor` in
 * lib/nav.ts; this page owns the h2.
 *
 * The VoicePanel keeps its draft unless `send` resolves true, so an unavailable or failed send loses
 * nothing. Only text from `messages` renders as the exchange; no reply is ever made up here.
 */
export const VOICE_ASSISTANT_INTRO =
  'Speak or type a message for Bunny. Check the text before you send it. Your conversations are saved to your account.'
export const LATEST_EXCHANGE_LABEL = 'Latest exchange'

/** The last user message and the assistant reply that follows it, if any. */
export function latestExchange(messages: readonly ChatMessage[]): { user: ChatMessage | null; reply: ChatMessage | null } {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      const next = messages[i + 1]
      return { user: messages[i], reply: next?.role === 'assistant' ? next : null }
    }
  }
  return { user: null, reply: null }
}

export function VoiceAssistant() {
  const chat = useChat()
  const isUnavailable = chat.available === false || chat.unavailable
  const canSend = chat.available === true && !chat.unavailable
  const { user, reply } = latestExchange(chat.messages)
  const onRetry = chat.canRetry
    ? () => void chat.retryLast()
    : chat.error === CHAT_ERRORS.load
      ? () => void chat.reload()
      : undefined

  return (
    <section aria-labelledby="voice-assistant-heading" className="flex min-w-0 flex-col gap-space-md">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id="voice-assistant-heading"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          Voice Assistant
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{VOICE_ASSISTANT_INTRO}</p>
      </div>

      <SafetyNotice />
      <ChatContextNotice />

      <div className="relative flex min-w-0 flex-col items-center gap-space-md overflow-hidden rounded-3xl bg-surface-container-low p-5 shadow-glow-lg">
        <div aria-hidden="true" className="pointer-events-none absolute -left-12 -top-12 h-40 w-40 rounded-full bg-primary-container/35 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-10 -right-10 h-48 w-48 rounded-full bg-secondary-container/40 blur-3xl" />
        <BunnyAvatar size="lg" halo alt="" className="relative" />
        <div className="relative w-full min-w-0">
          <VoicePanel
            onConfirm={chat.send}
            canSend={canSend}
            pending={chat.sending}
            note={chat.available === null && !chat.unavailable ? CHECKING_AVAILABILITY : null}
          />
        </div>
      </div>

      {isUnavailable && <AssistantUnavailable />}

      <p role="status" aria-live="polite" className="font-label-md text-label-md text-primary empty:hidden">
        {chat.sending ? PENDING_TEXT : ''}
      </p>

      {chat.error && (
        <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-3xl bg-error-container px-4 py-3 text-on-error-container">
          <Icon name="error" className="text-[20px]" />
          <p aria-live="polite" className="min-w-0 flex-1 break-words font-body-md text-body-md">
            {chat.error}
          </p>
          {onRetry && (
            <PillButton variant="dark" className="min-h-11" onClick={onRetry} disabled={chat.sending}>
              {RETRY_LABEL}
            </PillButton>
          )}
        </div>
      )}

      {user && (
        <section aria-label={LATEST_EXCHANGE_LABEL} className="flex min-w-0 flex-col gap-3 rounded-3xl bg-surface-container-low p-4">
          <div className="min-w-0 self-end rounded-2xl bg-primary-container px-4 py-2 text-on-primary-container">
            <p className="font-label-md text-label-md">You</p>
            <p className="whitespace-pre-wrap break-words font-body-md text-body-md">{user.text}</p>
          </div>
          {reply && (
            <div className="min-w-0 self-start rounded-2xl bg-surface-container-lowest px-4 py-2 text-on-surface shadow-sm">
              <p className="font-label-md text-label-md text-primary">Bunny</p>
              <p className="whitespace-pre-wrap break-words font-body-md text-body-md">{reply.text}</p>
            </div>
          )}
        </section>
      )}
    </section>
  )
}
