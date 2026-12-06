import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

export function SpeechBubble({ title, tag, children, className }: { title?: string; tag?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex-1 rounded-2xl bg-surface-container-lowest/90 p-3.5 shadow-[0_4px_16px_rgba(111,87,110,0.06)] backdrop-blur-sm', className)}>
      {(title || tag) && (
        <div className="mb-1 flex items-center justify-between gap-1">
          {title && <span className="font-headline-sm text-headline-sm text-primary">{title}</span>}
          {tag && <span className="rounded-full bg-tertiary-fixed/60 px-2 py-0.5 font-label-sm text-label-sm text-tertiary">{tag}</span>}
        </div>
      )}
      <div className="font-body-md text-body-md leading-relaxed text-on-surface-variant">{children}</div>
    </div>
  )
}
