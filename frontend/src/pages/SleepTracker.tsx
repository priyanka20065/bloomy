/** Sleep page: hero, log form, goal and reminder, history with chart, trends. */
import { useMemo, useState } from 'react'
import { GoalReminderCard } from '../components/sleep/GoalReminderCard'
import { HistoryCard } from '../components/sleep/HistoryCard'
import { LogSleepCard } from '../components/sleep/LogSleepCard'
import { SleepHero } from '../components/sleep/SleepHero'
import { TrendsCard } from '../components/sleep/TrendsCard'
import { ErrorState, Skeleton } from '../components/ui'
import { todayISO } from '../lib/dates'
import { useSleepLog } from '../lib/hooks/useSleepLog'

export function SleepTracker() {
  const today = useMemo(() => todayISO(), [])
  const log = useSleepLog(today)
  const [date, setDate] = useState(today)
  const [nonce, setNonce] = useState(0)
  const entry = log.entries.find((e) => e.date === date) ?? null
  const latest = log.entries.length ? log.entries[log.entries.length - 1] : null
  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Sleep</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Rest and rhythm, gently tracked.</p>
      </div>
      {log.error ? (
        <ErrorState message="Could not load your sleep. Check your connection and try again." onRetry={() => void log.reload()} />
      ) : (
        <div className="grid min-w-0 grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <SleepHero latest={latest} today={today} goalMin={log.goalMin} loading={log.loading} />
            <LogSleepCard today={today} date={date} onDate={setDate} entry={entry} loading={log.loading} nonce={nonce} onSave={log.save} />
            <GoalReminderCard goalMin={log.goalMin} reminder={log.reminder} onGoal={log.saveGoal} onReminder={log.saveReminder} />
          </div>
          <div className="flex min-w-0 flex-col gap-space-lg">
            {log.loading ? (
              <div role="status" aria-label="Loading your nights" className="flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-space-lg">
                <Skeleton className="h-6 w-40" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-6 w-56" />
              </div>
            ) : (
              <>
                <HistoryCard
                  entries={log.entries}
                  today={today}
                  goalMin={log.goalMin}
                  onEdit={(e) => {
                    setDate(e.date)
                    setNonce((n) => n + 1)
                    document.getElementById('log-sleep')?.scrollIntoView?.({ behavior: 'smooth' })
                  }}
                />
                <TrendsCard entries={log.entries} today={today} goalMin={log.goalMin} />
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
