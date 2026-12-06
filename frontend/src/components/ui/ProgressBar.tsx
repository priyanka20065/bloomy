import { cn } from '../../lib/cn'

interface Props {
  /** 0..1 */
  value: number
  color?: string
  label?: string
  className?: string
}

export function ProgressBar({ value, color = 'bg-primary-container', label, className }: Props) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-surface-container-high', className)}
    >
      <div className={cn('h-full rounded-full', color)} style={{ width: `${pct}%` }} />
    </div>
  )
}

export interface Segment {
  /** percentage width, segments should sum to 100 */
  width: number
  color: string
}

/** Cycle-phase style track: p-0.5 pill with colored segments and an optional marker. */
export function SegmentedBar({ segments, marker, label }: { segments: Segment[]; marker?: number; label?: string }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="relative flex h-3 w-full overflow-hidden rounded-full bg-surface-container-highest p-0.5"
    >
      {segments.map((s, i) => (
        <div key={i} className={cn('h-full', s.color)} style={{ width: `${s.width}%` }} />
      ))}
      {marker !== undefined && (
        <span
          className="absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-surface-container-lowest shadow-sm"
          style={{ left: `calc(${Math.min(100, Math.max(0, marker))}% - 4px)` }}
        />
      )}
    </div>
  )
}
