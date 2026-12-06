import { Link } from 'react-router-dom'
import { BunnyAvatar, Card, Icon, SectionHeader, Skeleton, SpeechBubble } from '../components/ui'
import { HubTiles } from './HubPage'
import { HUBS } from '../lib/nav'
import { useAuth } from '../lib/auth'
import { countdownLabel } from '../lib/appointments'
import { useAppointments } from '../lib/hooks/useAppointments'
import { useHabits } from '../lib/hooks/useHabits'
import { useNotes } from '../lib/hooks/useNotes'
import { useTasks } from '../lib/hooks/useTasks'

const tileCls = 'flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-low p-3 transition-transform active:scale-95'

interface TileProps {
  to: string
  icon: string
  label: string
  bg: string
  loading: boolean
  error: boolean
  value: string
  sub?: string
}

function StatTile({ to, icon, label, bg, loading, error, value, sub }: TileProps) {
  return (
    <Link to={to} className={tileCls}>
      <div className={`flex h-9 w-9 items-center justify-center rounded-2xl ${bg}`}>
        <Icon name={icon} className="text-[20px]" />
      </div>
      {loading ? (
        <div className="flex flex-col gap-1.5" aria-busy="true">
          <Skeleton className="h-7 w-10" />
          <Skeleton className="h-3 w-16" />
        </div>
      ) : (
        <>
          <span className={`leading-none text-on-surface ${value.length > 6 && !error ? 'font-title-md text-title-md' : 'font-display-lg-mobile text-display-lg-mobile'}`}>{error ? '—' : value}</span>
          {error ? (
            <span className="font-body-sm text-body-sm text-on-surface-variant">Could not load</span>
          ) : (
            sub && <span className="font-body-sm text-body-sm text-on-surface-variant">{sub}</span>
          )}
        </>
      )}
      <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">{label}</span>
    </Link>
  )
}

export function Life() {
  const { user } = useAuth()
  const first = user?.name.split(' ')[0] ?? 'there'
  const hub = HUBS.life
  const tasks = useTasks()
  const notes = useNotes()
  const habits = useHabits()
  const appts = useAppointments()

  const dueToday = tasks.counts.dueToday + tasks.counts.overdue
  const habitsDone = !habits.loading && !habits.error && habits.summary.due > 0 && habits.summary.done >= habits.summary.due
  const stepsToday = !tasks.loading && !tasks.error ? dueToday : 0
  const next = appts.next

  const bubbleTitle = `You're doing lovely, ${first} \u{1F33F}`
  let bubbleText = "Small steps count. Pick one gentle thing for today, and I'll cheer you on."
  if (habitsDone) {
    bubbleText = 'Your whole garden is watered today!'
  } else if (stepsToday > 0) {
    bubbleText = `You have ${stepsToday} small ${stepsToday === 1 ? 'step' : 'steps'} today. One at a time.`
  }

  return (
    <>
      <div>
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">{hub.headline}</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">{hub.description}</p>
      </div>
      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        <Card>
          <SectionHeader icon="today" title="Today at a glance" accent="plum" />
          <div className="grid grid-cols-3 gap-space-sm">
            <StatTile
              to="/life/tasks"
              icon="checklist_rtl"
              label="Open tasks"
              bg="bg-tertiary-fixed text-tertiary"
              loading={tasks.loading}
              error={!!tasks.error}
              value={String(tasks.counts.open)}
              sub={dueToday > 0 ? `${dueToday} due today` : 'Nothing due today'}
            />
            <StatTile
              to="/life/notes"
              icon="sticky_note_2"
              label="Notes"
              bg="bg-peach text-primary"
              loading={notes.loading}
              error={!!notes.error}
              value={String(notes.active.length)}
            />
            <StatTile
              to="/life/habit-garden"
              icon="potted_plant"
              label="Habits today"
              bg="bg-sage text-on-surface"
              loading={habits.loading}
              error={!!habits.error}
              value={habits.habits.length === 0 ? 'No habits yet' : `${habits.summary.done} of ${habits.summary.due}`}
            />
          </div>
          <Link to="/life/appointments" className="mt-space-sm flex items-center gap-3 rounded-2xl bg-surface-container p-3">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-2xl bg-mist text-on-surface-variant">
              <Icon name="event_available" className="text-[20px]" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="block font-label-sm text-label-sm uppercase tracking-wider text-secondary">Next appointment</span>
              {appts.loading ? (
                <div className="mt-1 flex flex-col gap-1.5" aria-busy="true">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              ) : appts.error ? (
                <>
                  <span className="block font-title-md text-title-md text-on-surface">—</span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant">Could not load</span>
                </>
              ) : next ? (
                <>
                  <span className="block truncate font-title-md text-title-md text-on-surface">{countdownLabel(next, new Date())}</span>
                  <span className="block truncate font-body-sm text-body-sm text-on-surface-variant">
                    {next.doctor ? `With ${next.doctor}` : 'Appointment'}
                  </span>
                </>
              ) : (
                <>
                  <span className="block font-title-md text-title-md text-on-surface">Nothing booked</span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant">Add one</span>
                </>
              )}
            </div>
            <Icon name="chevron_right" className="text-[20px] text-outline" />
          </Link>
        </Card>
        <Card variant="soft" className="overflow-hidden">
          <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-primary-container/30 blur-2xl" />
          <div className="relative z-10 flex items-start gap-3.5">
            <BunnyAvatar size="md" sparkle />
            <SpeechBubble title={bubbleTitle}>{bubbleText}</SpeechBubble>
          </div>
        </Card>
      </div>
      <HubTiles tab="life" />
    </>
  )
}
