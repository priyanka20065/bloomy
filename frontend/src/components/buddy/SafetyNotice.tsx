import { useId } from 'react'
import { EMERGENCY_STATEMENT, SAFETY_NOTICE, SAFETY_NOTICE_TITLE } from '../../lib/companionCopy'
import { cn } from '../../lib/cn'
import { Icon } from '../ui'

/** The Safety_Notice with the emergency statement (Requirements 13.1–13.3). Shared by Chat and Voice Assistant. */
export function SafetyNotice({ className }: { className?: string }) {
  const id = useId()
  return (
    <aside
      aria-labelledby={id}
      className={cn(
        'flex min-w-0 items-start gap-3 rounded-3xl border border-hairline bg-surface-container-low px-4 py-3',
        className,
      )}
    >
      <Icon name="spa" className="mt-0.5 text-[20px] text-tertiary" />
      <div className="min-w-0">
        <h3 id={id} className="font-label-lg text-label-lg text-on-surface">
          {SAFETY_NOTICE_TITLE}
        </h3>
        <p className="break-words font-body-sm text-body-sm text-on-surface-variant">{SAFETY_NOTICE}</p>
        <p className="mt-1 break-words font-body-sm text-body-sm font-semibold text-on-surface">{EMERGENCY_STATEMENT}</p>
      </div>
    </aside>
  )
}
