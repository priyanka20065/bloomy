import { useState } from 'react'
import { Card, Chip, EmptyState, Icon, PillButton } from '../ui'
import { ROUTINE_CATEGORIES, type Routine } from '../../data/routines'
import { suggestRoutines } from '../../lib/fitness'
import { cn } from '../../lib/cn'

/** "Low energy today?" switch plus the filtered routine cards. `lowEnergy` is the effective value. */
export function RoutineLibrary({ lowEnergy, auto, onToggle, onStart }: { lowEnergy: boolean; auto: boolean; onToggle: () => void; onStart: (r: Routine) => void }) {
  const [cat, setCat] = useState<string>('')
  const list = suggestRoutines(lowEnergy, cat || undefined)
  return (
    <Card aria-labelledby="routines-h" className="min-w-0">
      <h3 id="routines-h" className="font-headline-md text-headline-md text-on-surface">
        Guided routines
      </h3>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-surface-container-low px-4 py-3">
        <span id="low-energy-label" className="font-label-lg text-label-lg text-on-surface">
          Low energy today?
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={lowEnergy}
          aria-labelledby="low-energy-label"
          onClick={onToggle}
          className={cn('relative h-7 w-12 shrink-0 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', lowEnergy ? 'bg-primary-container' : 'bg-surface-container-highest')}
        >
          <span aria-hidden="true" className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-surface-container-lowest shadow-sm', lowEnergy ? 'left-[22px]' : 'left-0.5')} />
        </button>
      </div>
      {lowEnergy && (
        <p className="mt-2 font-body-sm text-body-sm text-on-surface-variant" role="status">
          {auto ? 'You seem to be running low today, so we are showing gentle routines only. Rest counts too.' : 'Showing gentle routines only. Rest counts too.'}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Routine category">
        <Chip selected={!cat} onClick={() => setCat('')}>
          All
        </Chip>
        {ROUTINE_CATEGORIES.map((c) => (
          <Chip key={c.id} selected={cat === c.id} onClick={() => setCat(c.id)}>
            {c.label}
          </Chip>
        ))}
      </div>
      <ul className="mt-3 flex flex-col gap-2">
        {list.map((r) => (
          <li key={r.id} data-testid="routine-card" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline p-3">
            <div className="min-w-0">
              <p className="break-words font-label-lg text-label-lg text-on-surface">{r.title}</p>
              <p className="flex flex-wrap items-center gap-x-2 font-label-sm text-label-sm text-secondary">
                <span>{r.durationMin} min</span>
                <span>{r.intensity}</span>
                {r.gentle && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-sage px-2 py-0.5 text-on-surface">
                    <Icon name="spa" className="text-[12px]" />
                    Gentle
                  </span>
                )}
              </p>
            </div>
            <PillButton variant="compact" aria-label={`Start ${r.title}`} onClick={() => onStart(r)}>
              Start
            </PillButton>
          </li>
        ))}
      </ul>
      {!list.length && <EmptyState bunny={false} title="No routines here" description="Try another category. A gentle stretch is always a good option." />}
    </Card>
  )
}
