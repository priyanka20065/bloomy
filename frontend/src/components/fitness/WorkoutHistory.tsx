import { useState } from 'react'
import { Card, EmptyState, PillButton } from '../ui'
import { Chart } from '../wellness/Chart'
import { ConfirmDelete } from '../wellness/Fields'
import { WorkoutFormFields, emptyForm, formOf } from './WorkoutFormFields'
import { parseISO } from '../../lib/dates'
import { CATEGORY_NAME, type ActivityData, type ActivityEntry, type DayActivity, type WeekBucket, type WorkoutForm } from '../../lib/fitness'
import type { WaitingActivity } from '../../lib/hooks/useFitness'
import { WaitingBadge } from '../offline/WaitingBadge'

const fmtDay = (iso: string, o: Intl.DateTimeFormatOptions) => parseISO(iso).toLocaleDateString(undefined, o)

export function AddWorkoutCard({ onAdd }: { onAdd: (f: WorkoutForm) => Promise<boolean> }) {
  return (
    <Card aria-labelledby="log-h" className="min-w-0">
      <h3 id="log-h" className="font-headline-md text-headline-md text-on-surface">
        Log a workout
      </h3>
      <div className="mt-3">
        <WorkoutFormFields initial={emptyForm()} submitLabel="Add workout" onSubmit={onAdd} />
      </div>
    </Card>
  )
}

const detailsOf = (a: Pick<ActivityData, 'category' | 'durationMin' | 'intensity' | 'distanceKm'>) =>
  `${CATEGORY_NAME[a.category] ?? CATEGORY_NAME.other} · ${a.durationMin} min${a.intensity ? ` · ${a.intensity}` : ''}${a.distanceKm !== undefined ? ` · ${a.distanceKm} km` : ''}`

/**
 * Last 30 days of workouts grouped by day (newest first), with the activity chart and weekly totals.
 * `waiting` rows (Queued_Entries, Requirements 13.1, 13.4) show in their day with the Waiting_Marker and
 * no edit or delete controls; they are not part of the charts.
 */
export function WorkoutHistory({ activities, waiting = [], days, weeks, onEdit, onRemove }: { activities: ActivityEntry[]; waiting?: WaitingActivity[]; days: DayActivity[]; weeks: WeekBucket[]; onEdit: (id: string, date: string, f: WorkoutForm) => Promise<boolean>; onRemove: (id: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState<string | null>(null)
  const dates = Array.from(new Set([...waiting.map((w) => w.date), ...activities.map((a) => a.date)])).sort().reverse()
  return (
    <Card aria-labelledby="hist-h" className="min-w-0">
      <h3 id="hist-h" className="font-headline-md text-headline-md text-on-surface">
        Your movement
      </h3>
      {activities.length === 0 && waiting.length === 0 ? (
        <div className="mt-3">
          <EmptyState title="No workouts yet" description="A 10-minute walk is a lovely start." />
        </div>
      ) : (
        <>
          <Chart className="mt-3" title="Active minutes per day, last 30 days" unit="min" points={days.map((d) => ({ label: fmtDay(d.date, { month: 'short', day: 'numeric' }), value: d.activeMin }))} />
          <Chart className="mt-3" title="Active minutes per week" unit="min" points={weeks.map((w, i) => ({ label: i === weeks.length - 1 ? 'This week' : `${weeks.length - 1 - i} wk ago`, value: w.stats.activeMin }))} />
          <ul className="mt-4 flex flex-col gap-4">
            {dates.map((date) => (
              <li key={date}>
                <h4 className="font-label-lg text-label-lg text-secondary">{fmtDay(date, { weekday: 'long', month: 'short', day: 'numeric' })}</h4>
                <ul className="mt-1 flex flex-col gap-2">
                  {waiting
                    .filter((w) => w.date === date)
                    .map((w) => (
                      <li key={`waiting-${w.clientId}`} data-testid="waiting-entry" className="rounded-2xl border border-hairline p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="break-words font-label-lg text-label-lg text-on-surface">{w.data.name}</p>
                            <p className="font-label-sm text-label-sm text-secondary">{detailsOf(w.data)}</p>
                          </div>
                          <WaitingBadge />
                        </div>
                      </li>
                    ))}
                  {activities
                    .filter((a) => a.date === date)
                    .map((a) => (
                      <li key={a.id} className="rounded-2xl border border-hairline p-3">
                        {editing === a.id ? (
                          <WorkoutFormFields
                            initial={formOf(a)}
                            submitLabel="Save changes"
                            onCancel={() => setEditing(null)}
                            onSubmit={async (f) => {
                              const ok = await onEdit(a.id, a.date, f)
                              if (ok) setEditing(null)
                              return ok
                            }}
                          />
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="break-words font-label-lg text-label-lg text-on-surface">{a.name}</p>
                              <p className="font-label-sm text-label-sm text-secondary">
                                {CATEGORY_NAME[a.category]} · {a.durationMin} min{a.intensity ? ` · ${a.intensity}` : ''}
                                {a.distanceKm !== undefined ? ` · ${a.distanceKm} km` : ''}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <PillButton variant="compactWhite" icon="edit" aria-label={`Edit ${a.name}`} onClick={() => setEditing(a.id)}>
                                Edit
                              </PillButton>
                              <ConfirmDelete what={a.name} onConfirm={() => void onRemove(a.id)} />
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}
