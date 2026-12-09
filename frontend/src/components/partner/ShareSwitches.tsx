import { useId } from 'react'
import { cn } from '../../lib/cn'
import type { Share, ShareKey } from '../../lib/partner'
import { Card } from '../ui'

interface Row {
  key: ShareKey
  label: string
  hint: string
}

const ROWS: readonly Row[] = [
  { key: 'mood', label: 'Mood', hint: 'Your mood and its score.' },
  { key: 'moodNotes', label: 'Mood notes', hint: 'The note you write with a mood. Needs Mood.' },
  { key: 'cycle', label: 'Period and cycle', hint: 'Period days and your cycle dates. No symptoms or notes.' },
  { key: 'water', label: 'Water', hint: 'Your daily water total and goal.' },
  { key: 'steps', label: 'Steps', hint: 'Your daily steps and goal.' },
  { key: 'tasks', label: 'Let my partner add and edit my tasks', hint: 'Your partner sees your tasks and can add tasks for you.' },
]

interface Props {
  share: Share
  /** Hide the cycle switch (profile says male). */
  showCycle: boolean
  busy: boolean
  onChange: (key: ShareKey, on: boolean) => void
}

/** 'What I share' switches. Every one is off until turned on, except Mood. */
export function ShareSwitches({ share, showCycle, busy, onChange }: Props) {
  const id = useId()
  return (
    <Card as="section" aria-labelledby={`${id}-heading`} className="flex flex-col gap-2">
      <h2 id={`${id}-heading`} className="font-headline-sm text-headline-sm text-on-surface">
        What I share
      </h2>
      <ul className="flex flex-col divide-y divide-hairline">
        {ROWS.filter((r) => r.key !== 'cycle' || showCycle).map((r) => {
          const on = share[r.key]
          const blocked = r.key === 'moodNotes' && !share.mood
          const labelId = `${id}-${r.key}-label`
          const hintId = `${id}-${r.key}-hint`
          return (
            <li key={r.key} className="flex min-w-0 items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p id={labelId} className="font-label-lg text-label-lg text-on-surface">
                  {r.label}
                </p>
                <p id={hintId} className="font-body-sm text-body-sm text-on-surface-variant">
                  {r.hint}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-labelledby={labelId}
                aria-describedby={hintId}
                disabled={blocked}
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy) onChange(r.key, !on)
                }}
                className={cn(
                  'inline-flex min-h-11 min-w-[72px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 font-label-lg text-label-lg transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
                  on ? 'border-primary-container bg-primary-container text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
                )}
              >
                <span aria-hidden="true" className={cn('h-2.5 w-2.5 rounded-full', on ? 'bg-on-primary-container' : 'border border-current')} />
                {on ? 'On' : 'Off'}
              </button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
