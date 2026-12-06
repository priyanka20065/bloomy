import type { MouseEvent } from 'react'
import { cn } from '../../lib/cn'

export const SKIP_LINK_TEXT = 'Skip to main content'

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

export interface SkipLinkProps {
  className?: string
}

/**
 * First focusable element: hidden until keyboard focus, then jumps focus to the element with id
 * `main` (the layout gives it tabIndex={-1}). Does not change the URL or route.
 */
export function SkipLink({ className }: SkipLinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    document.getElementById('main')?.focus()
  }

  return (
    <a
      href="#main"
      onClick={onClick}
      className={cn(
        'sr-only focus:not-sr-only focus:fixed focus:left-space-md focus:top-space-md focus:z-[100]',
        'focus:inline-flex focus:min-h-[44px] focus:items-center focus:justify-center focus:rounded-full',
        'focus:bg-primary focus:px-space-lg focus:py-space-sm focus:text-on-primary focus:shadow-sm',
        'font-label-lg text-label-lg',
        FOCUS_RING,
        className,
      )}
    >
      {SKIP_LINK_TEXT}
    </a>
  )
}
