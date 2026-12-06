import type { ReactNode } from 'react'
import { Icon } from './Icon'
import { ACCENT_CLASSES, type Accent } from './accents'
import { cn } from '../../lib/cn'

interface Props {
  icon?: string
  eyebrow?: string
  title: string
  accent?: Accent
  right?: ReactNode
  className?: string
}

export function SectionHeader({ icon, eyebrow, title, accent = 'rose', right, className }: Props) {
  return (
    <div className={cn('mb-4 flex items-center justify-between gap-3', className)}>
      <div className="flex min-w-0 items-center gap-2">
        {icon && (
          <div className={cn('flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full', ACCENT_CLASSES[accent])}>
            <Icon name={icon} className="text-[18px]" />
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <span className="block font-label-sm text-label-sm uppercase tracking-widest text-secondary">{eyebrow}</span>
          )}
          <h2 className="truncate font-headline-sm text-headline-sm text-on-surface">{title}</h2>
        </div>
      </div>
      {right}
    </div>
  )
}
