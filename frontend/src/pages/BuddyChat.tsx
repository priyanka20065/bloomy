import { useState } from 'react'
import { ChatConversation } from '../components/buddy/ChatConversation'
import { SafetyNotice } from '../components/buddy/SafetyNotice'
import { ErrorState } from '../components/ui'
import { CHAT_ERRORS, useChat } from '../lib/hooks/useChat'

/**
 * Chat_Screen at /buddy/chat (Requirements 4.1, 4.5, 4.6, 4.8, 16.1). Wires `useChat` to ChatConversation.
 * The header title and back button come from `headerFor` in lib/nav.ts; this page owns the h2.
 *
 * States: loading (status and list in flight), empty (no messages in the viewed conversation),
 * unavailable (status says chat is off, or a reply came back `ai_disabled`), error (the conversation
 * list or status failed to load, with Try again, or a send failed, with Try again when safe), and
 * populated. Every bubble comes from `useChat().messages`, so nothing fabricated renders while unavailable.
 */
export const BUDDY_CHAT_INTRO =
  'Share how your day is going or what is on your mind. Your conversations are saved to your account.'

export function BuddyChat() {
  const chat = useChat()
  // The draft lives here so it survives a load error and retry, and is never cleared by unavailability.
  const [draft, setDraft] = useState('')
  const loadFailed = !chat.loading && chat.error === CHAT_ERRORS.load

  return (
    <section aria-labelledby="buddy-chat-heading" className="flex min-w-0 flex-col gap-space-md">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id="buddy-chat-heading"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          Chat
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{BUDDY_CHAT_INTRO}</p>
      </div>

      {loadFailed ? (
        <>
          <SafetyNotice />
          <div className="[&_button]:min-h-11 motion-reduce:[&_button]:transition-none">
            <ErrorState message={CHAT_ERRORS.load} onRetry={() => void chat.reload()} />
          </div>
        </>
      ) : (
        <ChatConversation
          messages={chat.messages}
          conversations={chat.conversations}
          activeId={chat.active?.id ?? null}
          available={chat.available}
          unavailable={chat.unavailable}
          loading={chat.loading}
          pending={chat.sending}
          error={chat.error}
          onSend={chat.send}
          onRetry={chat.canRetry ? () => void chat.retryLast() : undefined}
          onOpen={chat.openConversation}
          onNew={chat.startNew}
          draft={draft}
          onDraftChange={setDraft}
        />
      )}
    </section>
  )
}
