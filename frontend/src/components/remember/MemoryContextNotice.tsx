import { cn } from '../../lib/cn'
import {
  MEMORY_CONTEXT_NOTICE,
  MEMORY_CONTEXT_NOTICE_TITLE,
  MEMORY_PERSONAL_NOTE,
} from '../../lib/companionCopy'
import { Icon } from '../ui'

export interface MemoryContextNoticeProps {
  className?: string
}

/**
 * Plain statement of the memory context rule (Requirement 7.8): only memories marked for context
 * may be sent, and only with a chat message the user sends. Also names memories as personal notes
 * rather than medical records (Requirement 13.6).
 */
export function MemoryContextNotice({ className }: MemoryContextNoticeProps) {
  return (
    <aside
      aria-label={MEMORY_CONTEXT_NOTICE_TITLE}
      className={cn(
        'flex min-w-0 items-start gap-3 rounded-3xl bg-surface-container-low p-space-md',
        className,
      )}
    >
      <Icon name="lock" className="mt-0.5 shrink-0 text-[22px] text-secondary" />
      <div className="min-w-0">
        <p className="font-title-md text-title-md text-on-surface">{MEMORY_CONTEXT_NOTICE_TITLE}</p>
        <p className="mt-1 break-words font-body-md text-body-md text-on-surface-variant">
          {MEMORY_CONTEXT_NOTICE}
        </p>
        <p className="mt-1 break-words font-body-md text-body-md text-on-surface-variant">
          {MEMORY_PERSONAL_NOTE}
        </p>
      </div>
    </aside>
  )
}
