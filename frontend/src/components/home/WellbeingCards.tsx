import { Link } from 'react-router-dom'
import { Card, Icon, ProgressBar, ProgressRing, Skeleton } from '../ui'
import { useOptionalProfile } from '../../lib/auth'
import { resolveGoals, goalProgress } from '../../lib/fitness'
import { todayISO } from '../../lib/dates'
import { useDailyMetrics, type DailyMetrics } from '../../lib/hooks/useDailyMetrics'
import { useTodayRecords } from '../../lib/hooks/useTodayRecords'
import { moodDef, sortEntries, type MoodData } from '../../lib/mood'
import { DEFAULT_SLEEP_GOAL_MIN } from '../../lib/sleep'

const QUALITY_LABEL: Record<number, string> = { 1: 'Very poor', 2: 'Poor', 3: 'Okay', 4: 'Good', 5: 'Great' }

const linkCls = 'font-label-md text-label-md font-semibold text-primary underline-offset-2 hover:underline'

/** "7h 30m" from hours (rounded to the minute). */
export function hm(hours: number): string {
  const total = Math.round(hours * 60)
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`.replace(/ 0(\d)m/, ' $1m')
}

function Chip({ icon, tint }: { icon: string; tint: string }) {
  return (
    <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full ${tint}`}>
      <Icon name={icon} className="text-[20px] text-on-surface" />
    </span>
  )
}

function Shell({ icon, tint, eyebrow, children }: { icon: string; tint: string; eyebrow: string; children: React.ReactNode }) {
  return (
    <Card as="article" className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-2.5">
        <Chip icon={icon} tint={tint} />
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

export function MoodTodayCard() {
  const { items, loading, error, reload } = useTodayRecords<MoodData>('mood_log')
  const entries = sortEntries(
    items.filter((r) => moodDef(r.data?.mood)).map((r) => ({ ...r.data, id: r.id, date: r.date ?? '', createdAt: r.createdAt })),
  )
  const last = entries[entries.length - 1]
  const def = last ? moodDef(last.mood) : undefined
  return (
    <Shell icon="local_florist" tint="bg-secondary-fixed" eyebrow="Mood">
      {loading && !last ? (
        <Loading />
      ) : last && def ? (
        <>
          <p className="font-title-md text-title-md font-bold text-on-surface">
            <span aria-hidden="true">{def.emoji}</span> {def.label}
          </p>
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            {[last.time ? `at ${last.time}` : '', entries.length >= 2 ? `${entries.length} check-ins today` : ''].filter(Boolean).join(' · ') || 'Checked in today'}
          </p>
          <Link to="/health/mood" className={linkCls}>
            Log another
          </Link>
        </>
      ) : error ? (
        <Quiet onRetry={() => void reload()} />
      ) : (
        <>
          <p className="font-title-md text-title-md font-bold text-on-surface">How are you feeling?</p>
          <Link to="/health/mood" className={linkCls}>
            Check in
          </Link>
        </>
      )}
    </Shell>
  )
}

export function SleepTodayCard({ metrics }: { metrics: DailyMetrics }) {
  const profile = useOptionalProfile()
  const today = todayISO()
  const hours = metrics.byDate.get(today)?.sleepHours ?? null
  const quality = metrics.sleepQuality.get(today)
  const goal = profile.sleepGoalMin ?? DEFAULT_SLEEP_GOAL_MIN
  return (
    <Shell icon="bedtime" tint="bg-lavender" eyebrow="Sleep">
      {metrics.loading && hours === null ? (
        <Loading />
      ) : hours !== null ? (
        <>
          <p className="font-title-md text-title-md font-bold text-on-surface">
            <span className="mr-1.5 font-body-sm text-body-sm font-normal text-on-surface-variant">Last night</span>
            {hm(hours)}
          </p>
          <ProgressBar value={goalProgress(hours * 60, goal)} label={`Sleep against your ${hm(goal / 60)} goal`} />
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Goal {hm(goal / 60)}
            {quality && QUALITY_LABEL[quality] ? ` · ${QUALITY_LABEL[quality]} quality` : ''}
          </p>
          <Link to="/health/sleep" className={linkCls}>
            Sleep details
          </Link>
        </>
      ) : metrics.error ? (
        <Quiet onRetry={() => void metrics.reload()} />
      ) : (
        <>
          <p className="font-title-md text-title-md font-bold text-on-surface">How did you sleep?</p>
          <Link to="/health/sleep" className={linkCls}>
            Log sleep
          </Link>
        </>
      )}
    </Shell>
  )
}

export function MoveTodayCard({ metrics }: { metrics: DailyMetrics }) {
  const profile = useOptionalProfile()
  const point = metrics.byDate.get(todayISO())
  const steps = point?.steps ?? 0
  const active = point?.activeMin ?? 0
  const goal = resolveGoals(profile.activityGoals).stepsPerDay
  const empty = steps === 0 && active === 0
  return (
    <Shell icon="directions_walk" tint="bg-sage" eyebrow="Move">
      {metrics.loading && empty ? (
        <Loading />
      ) : empty && metrics.error ? (
        <Quiet onRetry={() => void metrics.reload()} />
      ) : (
        <>
          <div className="flex items-center gap-4">
            <ProgressRing
              value={goalProgress(steps, goal)}
              size={72}
              label={`Steps today: ${steps.toLocaleString('en-US')} of ${goal.toLocaleString('en-US')}`}
            >
              <span className="font-label-md text-label-md font-bold text-on-surface">{steps.toLocaleString('en-US')}</span>
            </ProgressRing>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              of {goal.toLocaleString('en-US')} steps
              <br />
              <span data-testid="active-min">{Math.round(active)} active min</span>
            </p>
          </div>
          <Link to="/health/fitness" className={linkCls}>
            {empty ? 'Log steps or a workout' : 'Fitness details'}
          </Link>
        </>
      )}
    </Shell>
  )
}

export function TodayAtAGlance() {
  const today = todayISO()
  const metrics = useDailyMetrics({ from: today, to: today })
  return (
    <section aria-label="Today at a glance" className="flex flex-col gap-space-sm">
      <h2 className="font-title-md text-title-md font-bold text-on-surface">Today at a glance</h2>
      <div className="grid grid-cols-1 gap-space-md sm:grid-cols-3">
        <MoodTodayCard />
        <SleepTodayCard metrics={metrics} />
        <MoveTodayCard metrics={metrics} />
      </div>
    </section>
  )
}
