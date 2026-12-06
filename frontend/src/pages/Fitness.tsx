/** Fitness at /health/fitness: steps, guided routines, workouts, history and goals. */
import { useCallback, useState } from 'react'
import { AddWorkoutCard, WorkoutHistory } from '../components/fitness/WorkoutHistory'
import { GoalsEditor } from '../components/fitness/GoalsEditor'
import { RoutineLibrary } from '../components/fitness/RoutineLibrary'
import { RoutineSession } from '../components/fitness/RoutineSession'
import { TodayCard } from '../components/fitness/TodayCard'
import { Card, ErrorState, Skeleton } from '../components/ui'
import type { Routine } from '../data/routines'
import { useProfile } from '../lib/auth'
import { todayISO } from '../lib/dates'
import type { ActivityData, StepsData, WorkoutForm } from '../lib/fitness'
import { useFitness } from '../lib/hooks/useFitness'

export function Fitness() {
  const [today] = useState(todayISO)
  const f = useFitness(today)
  const { profile } = useProfile()
  const [manualLow, setManualLow] = useState<boolean | null>(null)
  const [session, setSession] = useState<Routine | null>(null)
  const low = manualLow ?? f.lowEnergy
  const { saveSteps, addWorkout, logRoutine } = f
  const closeSession = useCallback(() => setSession(null), [])
  const todayDay = f.days.find((d) => d.date === today)
  const week = f.weeks[f.weeks.length - 1].stats

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Fitness</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Move in the way that feels good today.</p>
      </div>
      {f.error ? (
        <ErrorState message="We could not load your fitness data. Please try again." onRetry={() => void f.reload()} />
      ) : f.loading ? (
        <Card aria-busy="true" aria-label="Loading fitness" className="flex flex-col gap-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </Card>
      ) : (
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <TodayCard
              steps={f.todaySteps}
              activeToday={todayDay?.activeMin ?? 0}
              week={week}
              goals={f.goals}
              onSaveSteps={(d: StepsData) => saveSteps(today, d)}
            />
            <AddWorkoutCard onAdd={(form: WorkoutForm) => addWorkout(today, form)} />
            <WorkoutHistory activities={f.activities} waiting={f.waiting} days={f.days} weeks={f.weeks} onEdit={f.editWorkout} onRemove={f.removeWorkout} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <RoutineLibrary lowEnergy={low} auto={manualLow === null && f.lowEnergy} onToggle={() => setManualLow(!low)} onStart={setSession} />
            <GoalsEditor key={JSON.stringify(f.goals)} goals={f.goals} isDefault={!profile.activityGoals} onSave={f.saveGoals} />
          </div>
        </div>
      )}
      {session && <RoutineSession routine={session} onClose={closeSession} onLog={(d: ActivityData) => logRoutine(d)} />}
    </>
  )
}
