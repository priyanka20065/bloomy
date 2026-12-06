import { cn } from '../../lib/cn'

/**
 * A bottle that fills with water. Only `transform` and `opacity` change, and both transitions are switched off
 * when the person prefers reduced motion, so the level then simply jumps.
 */
export function WaterBottle({ ml, goal, className }: { ml: number; goal: number; className?: string }) {
  const pct = goal > 0 ? Math.min(100, Math.round((ml / goal) * 100)) : 0
  return (
    <div role="img" aria-label={`Water bottle ${pct}% full: ${ml.toLocaleString()} of ${goal.toLocaleString()} ml`} className={cn('relative mx-auto flex w-28 flex-col items-center', className)}>
      <div aria-hidden="true" className="h-3 w-10 rounded-t-lg bg-secondary-fixed" />
      <div aria-hidden="true" className="relative h-52 w-full overflow-hidden rounded-b-[2.5rem] rounded-t-2xl border-2 border-secondary-fixed-dim bg-surface-container-lowest">
        <div
          data-testid="bottle-fill"
          className="absolute inset-0 origin-bottom bg-gradient-to-t from-secondary-container to-secondary-fixed transition-transform duration-700 ease-out motion-reduce:transition-none"
          style={{ transform: `translateY(${100 - pct}%)` }}
        />
        <div
          className="absolute inset-0 bg-white/30 transition-opacity duration-700 motion-reduce:transition-none"
          style={{ opacity: pct >= 100 ? 1 : 0 }}
        />
        <span className="absolute inset-0 flex items-center justify-center font-headline-sm text-headline-sm font-bold text-on-surface">{pct}%</span>
      </div>
    </div>
  )
}
