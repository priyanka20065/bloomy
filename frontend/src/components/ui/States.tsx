import type { ReactNode } from 'react'
import { BunnyAvatar } from './BunnyAvatar'
import { Icon } from './Icon'
import { PillButton } from './PillButton'

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={`inline-block animate-spin rounded-full border-2 border-primary-container border-t-primary ${className}`}
    />
  )
}

export function LoadingState({ message = 'Gathering your petals…' }: { message?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-space-xl text-center">
      <Spinner className="h-8 w-8" />
      <p className="font-body-md text-body-md text-on-surface-variant">{message}</p>
    </div>
  )
}

export function EmptyState({ title, description, action, bunny = true }: { title: string; description?: string; action?: ReactNode; bunny?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-primary-container bg-surface-container-low/60 px-margin py-space-xl text-center">
      {bunny && <BunnyAvatar size="md" halo />}
      <h3 className="font-headline-md text-headline-md text-on-surface">{title}</h3>
      {description && <p className="max-w-sm font-body-md text-body-md text-on-surface-variant">{description}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-3xl bg-error-container px-margin py-space-lg text-center text-on-error-container">
      <Icon name="error" className="text-[28px]" />
      <p className="font-body-md text-body-md">{message}</p>
      {onRetry && (
        <PillButton variant="dark" onClick={onRetry}>
          Try again
        </PillButton>
      )}
    </div>
  )
}

export function Skeleton({ className = 'h-5 w-24' }: { className?: string }) {
  return <span aria-hidden="true" className={`inline-block animate-pulse rounded-full bg-surface-container-high ${className}`} />
}

