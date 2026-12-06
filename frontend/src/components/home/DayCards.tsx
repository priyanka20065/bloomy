import { Link } from 'react-router-dom'
import { Card, Icon, ProgressRing, Skeleton } from '../ui'
import { APPT_KINDS, countdownLabel } from '../../lib/appointments'
import { goalProgress } from '../../lib/fitness'
import { useAppointments } from '../../lib/hooks/useAppointments'
import { useHabits } from '../../lib/hooks/useHabits'
import { useTasks } from '../../lib/hooks/useTasks'
import { todayISO } from '../../lib/dates'
import { dueLabel, filterTasks } from '../../lib/tasks'

const linkCls = 'font-label-md text-label-md font-semibold text-primary underline-offset-2 hover:underline'
const MAX = 3

function Shell({ icon, tint, eyebrow, children }: { icon: string; tint: string; eyebrow: string; children: React.ReactNode }) {
  return (
    <Card as="article" className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-2.5">
        <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full ${tint}`}>
          <Icon name={icon} className="text-[20px] text-on-surface" />
        </span>
        <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">{eyebrow}</span>
      </div>
      {children}
    </Card>
  )
}

function Quiet({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
      Could not load right now.
      <button type="button" onClick={onRetry} className={linkCls}>
        Try again
      </button>
    </p>
  )
}

const Loading = () => (
  <div className="flex flex-col gap-2" aria-busy="true">
    <Skeleton className="h-6 w-3/4" />
    <Skeleton className="h-4 w-1/2" />
  </div>
)

const muted = 'font-body-sm text-body-sm text-on-surface-variant'

function TasksCard() {
  const { tasks, loading, error, reload, toggle } = useTasks()
  const today = todayISO()
  const due = filterTasks(tasks, { view: 'today' }, today).sort(
    (a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99'),
  )
  const shown = due.slice(0, MAX)
  return (
    <Shell icon="checklist_rtl" tint="bg-tertiary-fixed" eyebrow="Tasks">
      {loading && tasks.length === 0 ? (
        <Loading />
      ) : error && tasks.length === 0 ? (
        <Quiet onRetry={() => void reload()} />
      ) : (
        <>
          {shown.length === 0 ? (
            <p className="font-title-md text-title-md font-bold text-on-surface">Nothing due today.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {shown.map((t) => (
                <li key={t.id} className="flex items-center gap-2.5">
                  <button
                    type="button"
                    aria-label={`Complete ${t.title}`}
                    onClick={() => void toggle(t)}
                    className="h-6 w-6 flex-shrink-0 rounded-full border-2 border-outline transition-colors hover:border-primary hover:bg-primary-container/30"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-body-md text-body-md text-on-surface">{t.title}</span>
                    <span className={muted}>{dueLabel(t, today)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {due.length > MAX && <p className={muted}>+{due.length - MAX} more</p>}
          <Link to="/life/tasks" className={linkCls}>
            Open tasks
          </Link>
        </>
      )}
    </Shell>
  )
}

function HabitsCard() {
  const { habits, loading, error, reload, summary, statsOf, checkIn } = useHabits()
  const thirsty = habits.filter((h) => {
    const s = statsOf(h)
    return s.dueToday && !s.doneToday
  })
  const shown = thirsty.slice(0, MAX)
  return (
    <Shell icon="potted_plant" tint="bg-sage" eyebrow="Habits">
      {loading && habits.length === 0 ? (
        <Loading />
      ) : error && habits.length === 0 ? (
        <Quiet onRetry={() => void reload()} />
      ) : habits.length === 0 ? (
        <Link to="/life/habit-garden" className={linkCls}>
          Plant your first habit
        </Link>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <ProgressRing
              value={goalProgress(summary.done, summary.due)}
              size={56}
              label={`Habits watered today: ${summary.done} of ${summary.due}`}
            >
              <span className="font-label-md text-label-md font-bold text-on-surface">{summary.done}</span>
            </ProgressRing>
            <p className="font-title-md text-title-md font-bold text-on-surface">
              {summary.done} of {summary.due} watered
            </p>
          </div>
          {shown.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {shown.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => void checkIn(h)}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-2xl bg-surface-container-low px-3 py-2 text-left font-label-md text-label-md text-on-surface transition-transform active:scale-95"
                  >
                    <Icon name="water_drop" className="text-[18px] text-primary" />
                    <span className="min-w-0 truncate">Water {h.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {thirsty.length > MAX && <p className={muted}>+{thirsty.length - MAX} more</p>}
          <Link to="/life/habit-garden" className={linkCls}>
            Open garden
          </Link>
        </>
      )}
    </Shell>
  )
}

function AppointmentCard() {
  const { next, loading, error, reload } = useAppointments()
  const kind = APPT_KINDS.find((k) => k.id === next?.kind)?.label
  return (
    <Shell icon="event_available" tint="bg-mist" eyebrow="Next appointment">
      {loading && !next ? (
        <Loading />
      ) : error && !next ? (
        <Quiet onRetry={() => void reload()} />
      ) : next ? (
        <Link to="/life/appointments" className="flex flex-col gap-0.5 rounded-2xl transition-opacity hover:opacity-80">
          <span className="font-title-md text-title-md font-bold text-on-surface">{countdownLabel(next, new Date())}</span>
          <span className={muted}>{next.doctor ? `With ${next.doctor}` : 'Appointment'}</span>
          {kind && <span className={muted}>{kind}</span>}
        </Link>
      ) : (
        <>
          <p className="font-title-md text-title-md font-bold text-on-surface">Nothing booked</p>
          <Link to="/life/appointments" className={linkCls}>
            Add one
          </Link>
        </>
      )}
    </Shell>
  )
}

export function YourDay() {
  return (
    <section aria-label="Your day" className="flex flex-col gap-space-sm">
      <h2 className="font-title-md text-title-md font-bold text-on-surface">Your day</h2>
      <div className="grid grid-cols-1 gap-space-md sm:grid-cols-3">
        <TasksCard />
        <HabitsCard />
        <AppointmentCard />
      </div>
    </section>
  )
}
