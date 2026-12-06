import { useState } from 'react'
import { GardenBed, type GardenPlant } from '../components/habits/GardenBed'
import { HabitDetail } from '../components/habits/HabitDetail'
import { HabitForm, TemplateChips, type HabitTemplate } from '../components/habits/HabitForm'
import { TodayHabits } from '../components/habits/TodayHabits'
import { Card, EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import type { Habit } from '../lib/habits'
import { useHabits } from '../lib/hooks/useHabits'

export function HabitGarden() {
  const h = useHabits()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [form, setForm] = useState<{ habit: Habit | null; template: HabitTemplate | null } | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const openNew = (template: HabitTemplate | null = null) => setForm({ habit: null, template })
  const selected = h.habits.find((x) => x.id === selectedId) ?? null
  const plants: GardenPlant[] = h.habits.map((x) => {
    const s = h.statsOf(x)
    return { id: x.id, name: x.name, kind: x.plant, stage: s.stage, thirsty: s.thirsty, doneToday: s.doneToday, dueToday: s.dueToday }
  })
  const empty = !h.loading && !h.error && h.habits.length === 0 && h.archived.length === 0
  const archive = async (habit: Habit) => {
    await h.setArchived(habit, true)
    setSelectedId(null)
  }
  const summaryText = h.summary.due === 0 ? 'Nothing due today. Your garden is resting.' : `${h.summary.done} of ${h.summary.due} watered today`
  return (
    <div className="flex min-w-0 flex-col gap-space-lg">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Habit Garden</h2>
          <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Grow gentle habits, one day at a time.</p>
        </div>
        <PillButton icon="add" onClick={() => openNew()}>
          Add a habit
        </PillButton>
      </div>
      {h.error ? (
        <ErrorState message="We could not load your garden." onRetry={() => void h.reload()} />
      ) : h.loading ? (
        <div role="status" aria-label="Loading your garden" className="flex flex-col gap-3 rounded-3xl bg-surface-container-lowest p-space-lg">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : (
        <div className={`grid min-w-0 gap-space-lg ${selected ? 'lg:grid-cols-[minmax(0,1fr)_380px]' : ''}`}>
          <div className="flex min-w-0 flex-col gap-3 lg:col-start-1">
            <GardenBed plants={plants} onSelect={setSelectedId} selectedId={selectedId} />
            {h.habits.length > 0 && (
              <p role="status" className="text-center font-label-lg text-label-lg text-on-surface-variant">
                {summaryText}
              </p>
            )}
          </div>
          {selected && (
            <div className="min-w-0 lg:col-start-2 lg:row-span-3 lg:row-start-1">
              <HabitDetail
                habit={selected}
                stats={h.statsOf(selected)}
                logs={h.logs}
                today={h.today}
                onSetCount={(habit, date, count) => void h.setCount(habit, date, count)}
                onEdit={() => setForm({ habit: selected, template: null })}
                onArchive={() => void archive(selected)}
                onClose={() => setSelectedId(null)}
              />
            </div>
          )}
          {empty ? (
            <div className="flex min-w-0 flex-col gap-3 lg:col-start-1">
              <EmptyState
                bunny={false}
                title="Plant your first habit"
                description="Pick an idea or start your own. Each check-in waters it a little."
                action={
                  <>
                    <TemplateChips onPick={(t) => openNew(t)} />
                    <PillButton icon="add" onClick={() => openNew()}>
                      Plant your first habit
                    </PillButton>
                  </>
                }
              />
            </div>
          ) : (
            h.habits.length > 0 && (
              <div className="min-w-0 lg:col-start-1">
                <TodayHabits
                  habits={h.habits}
                  statsOf={h.statsOf}
                  onWater={(habit, s) => void (s.doneToday ? h.undoCheckIn(habit) : h.checkIn(habit))}
                  onStep={(habit, delta) => void (delta > 0 ? h.checkIn(habit) : h.undoCheckIn(habit))}
                />
              </div>
            )
          )}
          {h.archived.length > 0 && (
            <div className="min-w-0 lg:col-start-1">
              <Card as="div">
                <details>
                  <summary className="cursor-pointer font-headline-sm text-headline-sm text-on-surface">Archived ({h.archived.length})</summary>
                  <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
                    {h.archived.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface-container-low p-3">
                        <span className="min-w-0 flex-1 truncate font-label-lg text-label-lg text-on-surface">{a.name}</span>
                        {confirmId === a.id ? (
                          <>
                            <span className="font-body-sm text-body-sm text-on-surface">Delete this habit and its watering history?</span>
                            <PillButton
                              variant="dark"
                              onClick={async () => {
                                await h.deleteHabit(a)
                                setConfirmId(null)
                              }}
                            >
                              Yes, delete
                            </PillButton>
                            <PillButton variant="ghost" onClick={() => setConfirmId(null)}>
                              Keep it
                            </PillButton>
                          </>
                        ) : (
                          <>
                            <PillButton variant="micro" aria-label={`Restore ${a.name}`} onClick={() => void h.setArchived(a, false)}>
                              Restore
                            </PillButton>
                            <PillButton variant="micro" aria-label={`Delete ${a.name}`} onClick={() => setConfirmId(a.id)}>
                              Delete
                            </PillButton>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </Card>
            </div>
          )}
        </div>
      )}
      {form && (
        <HabitForm
          habit={form.habit}
          template={form.template}
          onClose={() => setForm(null)}
          onAdd={h.addHabit}
          onUpdate={h.updateHabit}
          onArchive={archive}
          onDelete={async (habit) => {
            const ok = await h.deleteHabit(habit)
            if (ok) setSelectedId(null)
            return ok
          }}
        />
      )}
    </div>
  )
}
