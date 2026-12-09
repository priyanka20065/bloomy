import { addDays, friendlyDate, parseISO, toISO } from '../../lib/dates'
import { moodDef } from '../../lib/mood'
import { cycleStatus, dayTotal, type MoodEntryView, type PartnerView } from '../../lib/partner'
import { latestMoodFirst, type Category } from '../../lib/partnerSummary'
import { Card, Icon, ProgressBar } from '../ui'
import { PartnerTasks } from './PartnerTasks'

interface Props {
  category: Category
  name: string
  view: PartnerView
  today: string
  onChanged: () => void
}

/** Today first, then the 6 days before. */
const lastSevenDays = (today: string): string[] => Array.from({ length: 7 }, (_, i) => toISO(addDays(parseISO(today), -i)))

function MoodLine({ entry, today }: { entry: MoodEntryView; today: string }) {
  const def = moodDef(entry.mood)
  return (
    <li className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="text-[22px] leading-none">
        {def?.emoji ?? '\ud83d\ude42'}
      </span>
      <div className="min-w-0">
        <p className="font-label-lg text-label-lg text-on-surface">
          {def?.label ?? entry.mood}
          <span className="ml-2 font-body-sm text-body-sm text-on-surface-variant">
            {entry.date === today ? (entry.time ?? 'Today') : `${friendlyDate(entry.date, today)}${entry.time ? ` ${entry.time}` : ''}`}
          </span>
        </p>
        {entry.note && <p className="break-words font-body-md text-body-md text-on-surface-variant">{entry.note}</p>}
      </div>
    </li>
  )
}

function Days({ today, rows, goal, unit, color, label }: { today: string; rows: { date: string; value: number }[]; goal: number; unit: 'ml' | 'steps'; color: string; label: string }) {
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.date}>
          <p className="mb-1 flex items-baseline justify-between gap-2 font-body-md text-body-md text-on-surface">
            <span className="font-label-lg text-label-lg">{friendlyDate(r.date, today)}</span>
            <span>{unit === 'ml' ? `${r.value} of ${goal} ml` : `${r.value.toLocaleString('en-US')} of ${goal.toLocaleString('en-US')} steps`}</span>
          </p>
          <ProgressBar value={goal > 0 ? r.value / goal : 0} label={`${label} on ${friendlyDate(r.date, today)}`} color={color} />
        </li>
      ))}
    </ul>
  )
}

/** One category for today and the last 7 days. Only the keys the partner shares are present in `view`. */
export function PartnerDetail({ category, name, view, today, onChanged }: Props) {
  if (category === 'tasks') {
    return view.tasks ? <PartnerTasks name={name} records={view.tasks} today={today} onChanged={onChanged} /> : null
  }
  const days = lastSevenDays(today)
  if (category === 'mood') {
    const moods = [...(view.mood ?? [])].sort(latestMoodFirst)
    const todays = moods.filter((m) => m.date === today)
    const earlier = moods.filter((m) => m.date !== today)
    return (
      <Card as="section" aria-label={`${name}'s mood`} className="flex flex-col gap-4">
        <section aria-labelledby="partner-mood-today">
          <h2 id="partner-mood-today" className="mb-2 font-headline-sm text-headline-sm text-on-surface">
            Today
          </h2>
          {todays.length === 0 ? (
            <p className="font-body-md text-body-md text-on-surface-variant">No mood logged today.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {todays.map((m, i) => (
                <MoodLine key={`${m.date}-${m.time ?? ''}-${i}`} entry={m} today={today} />
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="partner-mood-week">
          <h2 id="partner-mood-week" className="mb-2 font-headline-sm text-headline-sm text-on-surface">
            Last 7 days
          </h2>
          {earlier.length === 0 ? (
            <p className="font-body-md text-body-md text-on-surface-variant">Nothing earlier this week.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {earlier.map((m, i) => (
                <MoodLine key={`${m.date}-${m.time ?? ''}-${i}`} entry={m} today={today} />
              ))}
            </ul>
          )}
        </section>
      </Card>
    )
  }
  if (category === 'cycle') {
    const cycle = view.cycle
    const status = cycle ? cycleStatus(cycle, today) : null
    const recent = [...(cycle?.periods ?? [])].sort((a, b) => b.start.localeCompare(a.start)).slice(0, 3)
    return (
      <Card as="section" aria-label="Period and cycle" className="flex flex-col gap-4">
        <section aria-labelledby="partner-cycle-status">
          <h2 id="partner-cycle-status" className="mb-1 font-headline-sm text-headline-sm text-on-surface">
            Today
          </h2>
          <p className="flex items-center gap-1.5 font-body-lg text-body-lg text-on-surface">
            <Icon name="calendar_month" className="text-[20px]" />
            {status ?? 'No cycle details yet.'}
          </p>
        </section>
        <section aria-labelledby="partner-cycle-recent">
          <h2 id="partner-cycle-recent" className="mb-2 font-headline-sm text-headline-sm text-on-surface">
            Recent periods
          </h2>
          {recent.length === 0 ? (
            <p className="font-body-md text-body-md text-on-surface-variant">No period days shared yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {recent.map((p) => (
                <li key={p.start} className="font-body-md text-body-md text-on-surface">
                  {friendlyDate(p.start, today)}
                  {p.end ? ` to ${friendlyDate(p.end, today)}` : ' (ongoing)'}
                </li>
              ))}
            </ul>
          )}
        </section>
      </Card>
    )
  }
  if (category === 'water' && view.water) {
    const rows = days.map((date) => ({ date, value: dayTotal(view.water?.days, date, 'ml') }))
    return (
      <Card as="section" aria-label={`${name}'s water`} className="flex flex-col gap-3">
        <h2 className="font-headline-sm text-headline-sm text-on-surface">Today and the last 7 days</h2>
        <Days today={today} rows={rows} goal={view.water.goalMl} unit="ml" color="bg-mist" label={`${name}'s water`} />
      </Card>
    )
  }
  if (category === 'steps' && view.steps) {
    const rows = days.map((date) => ({ date, value: dayTotal(view.steps?.days, date, 'steps') }))
    return (
      <Card as="section" aria-label={`${name}'s steps`} className="flex flex-col gap-3">
        <h2 className="font-headline-sm text-headline-sm text-on-surface">Today and the last 7 days</h2>
        <Days today={today} rows={rows} goal={view.steps.goal} unit="steps" color="bg-sage" label={`${name}'s steps`} />
      </Card>
    )
  }
  return null
}
