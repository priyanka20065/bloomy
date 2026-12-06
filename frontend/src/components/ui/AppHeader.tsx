import type { ReactNode } from 'react'
import bunny from '../../assets/bunny.webp'
import { Icon } from './Icon'
import { cn } from '../../lib/cn'

interface Props {
  title: string
  onBack?: () => void
  /** right-hand slot, typically the avatar menu */
  right?: ReactNode
  className?: string
}

export function AppHeader({ title, onBack, right, className }: Props) {
  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-40 bg-surface/85 pt-safe shadow-[0_4px_20px_-4px_rgba(239,185,207,0.18)] backdrop-blur-xl',
        className,
      )}
    >
      <div className="mx-auto flex h-16 max-w-content items-center justify-between gap-space-sm px-margin lg:px-8">
        <div className="flex min-w-0 items-center gap-space-sm">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className="-ml-2 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-high hover:text-on-surface"
            >
              <Icon name="arrow_back" />
            </button>
          )}
          <img src={bunny} alt="" className="h-8 w-8 flex-shrink-0 rounded-lg object-cover lg:hidden" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-label-sm text-label-sm uppercase tracking-widest text-secondary">Bloomly Sanctuary</span>
            <h1 className="truncate font-headline-sm text-headline-sm text-on-surface">{title}</h1>
          </div>
        </div>
        <div className="flex items-center gap-space-xs">{right}</div>
      </div>
    </header>
  )
}
