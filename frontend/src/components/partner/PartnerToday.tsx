import { useCallback, useEffect, useState } from 'react'
import { ApiError } from '../../lib/api'
import { addDays, friendlyDate, parseISO, toISO, todayISO } from '../../lib/dates'
import { moodDef } from '../../lib/mood'
import { cycleStatus, dayTotal, partnerApi, type MoodEntryView, type PartnerView, type Share } from '../../lib/partner'
import { Card, ErrorState, Icon, ProgressBar, Skeleton } from '../ui'
import { PartnerTasks } from './PartnerTasks'

interface Props {
  name: string
  /** What the partner shares with me. Only these categories are drawn. */
  theirShare: Share
}

const latestFirst = (a: MoodEntryView, b: MoodEntryView) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`)

function MoodLine({ entry, today }: { entry: MoodEntryView; today: string }) {
  const def = moodDef(entry.mood)
  return (
    <li className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="text-[22px] leading-none">
        {def?.emoji ?? '🙂'}
      </span>
      <div className="min-w-0">
        <p className="font-label-lg text-label-lg text-on-surface">
          {def?.label ?? entry.mood}
          <span className="ml-2 font-body-sm text-body-sm text-on-surface-variant">
            {entry.date === today ? (entry.time ?? 'Today') : friendlyDate(entry.date, today)}
          </span>
        </p>
        {entry.note && <p className="break-words font-body-md text-body-md text-on-surface-variant">{entry.note}</p>}
      </div>
    </li>
  )
}

/** "Today with <name>": only the categories the partner switched on, nothing for the others. */
export function PartnerToday({ name, theirShare }: Props) {
  const [today] = useState(todayISO)
  const [view, setView] = useState<PartnerView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const any = Object.values(theirShare).some(Boolean)

  const load = useCallback(async () => {
    try {
      setView(await partnerApi.view(toISO(addDays(parseISO(today), -6)), today))
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong')
    }
  }, [today])

  useEffect(() => {
    if (any) void load()
  }, [any, load])

  const heading = <h2 className="font-headline-sm text-headline-sm text-on-surface">Today with {name}</h2>
  if (!any) {
    return (
      <Card as="section" aria-label={`Today with ${name}`} className="flex flex-col gap-2">
        {heading}
        <p className="font-body-md text-body-md text-on-surface-variant">{name} has not shared anything with you yet.</p>
      </Card>
    )
  }
  if (error && !view) return <ErrorState message={`We could not load what ${name} shares.`} onRetry={() => void load()} />
  if (!view) {
    return (
      <Card role="status" aria-label={`Loading today with ${name}`} className="flex flex-col gap-3">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-12 w-full" />
      </Card>
    )
  }

  const moods = [...(view.mood ?? [])].sort(latestFirst)
  const todays = moods.filter((m) => m.date === today)
  const cycle = view.cycle ? cycleStatus(view.cycle, today) : null
  const waterMl = dayTotal(view.water?.days, today, 'ml')
  const steps = dayTotal(view.steps?.days, today, 'steps')

  return (
    <div className="flex flex-col gap-4">
      <Card as="section" aria-label={`Today with ${name}`} className="flex flex-col gap-4">
        {heading}
        {view.mood && (
          <section aria-labelledby="partner-mood-heading">
            <h3 id="partner-mood-heading" className="mb-2 font-label-lg text-label-lg text-secondary">
              Mood
            </h3>
            {moods.length === 0 ? (
              <p className="font-body-md text-body-md text-on-surface-variant">No mood logged recently.</p>
            ) : (
              <>
                <p className="mb-1 font-body-sm text-body-sm text-on-surface-variant">Latest</p>
                <ul className="flex flex-col gap-2">
                  <MoodLine entry={moods[0]} today={today} />
                </ul>
                {todays.length > 1 && (
                  <>
                    <p className="mb-1 mt-3 font-body-sm text-body-sm text-on-surface-variant">Today</p>
                    <ul className="flex flex-col gap-2">
                      {todays.map((m, i) => (
                        <MoodLine key={`${m.date}-${m.time ?? ''}-${i}`} entry={m} today={today} />
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </section>
        )}
        {view.cycle && (
          <section aria-labelledby="partner-cycle-heading">
            <h3 id="partner-cycle-heading" className="mb-1 font-label-lg text-label-lg text-secondary">
              Period and cycle
            </h3>
            <p className="flex items-center gap-1.5 font-body-lg text-body-lg text-on-surface">
              <Icon name="calendar_month" className="text-[20px]" />
              {cycle ?? 'No cycle details yet.'}
            </p>
          </section>
        )}
        {view.water && (
          <section aria-labelledby="partner-water-heading">
            <h3 id="partner-water-heading" className="mb-1 font-label-lg text-label-lg text-secondary">
              Water
            </h3>
            <p className="mb-1.5 font-body-md text-body-md text-on-surface">
              {waterMl} of {view.water.goalMl} ml
            </p>
            <ProgressBar value={view.water.goalMl > 0 ? waterMl / view.water.goalMl : 0} label={`${name}'s water today`} color="bg-mist" />
          </section>
        )}
        {view.steps && (
          <section aria-labelledby="partner-steps-heading">
            <h3 id="partner-steps-heading" className="mb-1 font-label-lg text-label-lg text-secondary">
              Steps
            </h3>
            <p className="mb-1.5 font-body-md text-body-md text-on-surface">
              {steps.toLocaleString('en-US')} of {view.steps.goal.toLocaleString('en-US')} steps
            </p>
            <ProgressBar value={view.steps.goal > 0 ? steps / view.steps.goal : 0} label={`${name}'s steps today`} color="bg-sage" />
          </section>
        )}
      </Card>
      {view.tasks && <PartnerTasks name={name} records={view.tasks} today={today} onChanged={() => void load()} />}
    </div>
  )
}
