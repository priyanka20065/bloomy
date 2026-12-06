import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

const R = 38
export const RING_CIRCUMFERENCE = 2 * Math.PI * R

/** Dash offset for a 0..1 value. Exported for tests. */
export function ringOffset(value: number): number {
  const v = Math.min(1, Math.max(0, value))
  return RING_CIRCUMFERENCE * (1 - v)
}

interface Props {
  /** 0..1 */
  value: number
  size?: number
  color?: string
  label?: string
  children?: ReactNode
  className?: string
}

export function ProgressRing({ value, size = 96, color = 'text-primary', label, children, className }: Props) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.min(1, Math.max(0, value)) * 100)}
      className={cn('relative flex flex-shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 96 96" className="-rotate-90" aria-hidden="true">
        <circle className="text-surface-container-high" cx="48" cy="48" r={R} fill="transparent" stroke="currentColor" strokeWidth="8" />
        <circle
          data-testid="ring-value"
          className={color}
          cx="48"
          cy="48"
          r={R}
          fill="transparent"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={ringOffset(value)}
        />
      </svg>
      {children && <div className="absolute flex flex-col items-center justify-center text-center">{children}</div>}
    </div>
  )
}
