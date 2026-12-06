import { CHAT_CONTEXT_NOTICE, CHAT_CONTEXT_NOTICE_TITLE } from '../../lib/companionCopy'
import { cn } from '../../lib/cn'

/**
 * Plain-English Chat_Context notice (Requirement 8.7), shown next to the Safety_Notice on Chat and
 * Voice Assistant. Fixed copy only; it describes the allow-list built by lib/chatContext.ts.
 */
export function ChatContextNotice({ className }: { className?: string }) {
  return (
    <aside
      aria-label={CHAT_CONTEXT_NOTICE_TITLE}
      className={cn('min-w-0 rounded-3xl bg-surface-container-low px-4 py-3', className)}
    >
      <p className="break-words font-body-sm text-body-sm text-on-surface-variant">
        <span className="font-semibold text-on-surface">{CHAT_CONTEXT_NOTICE_TITLE}: </span>
        {CHAT_CONTEXT_NOTICE}
      </p>
    </aside>
  )
}
