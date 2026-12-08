/**
 * Mood & Journal at /health/mood: quick mood log, journal and gratitude, mood calendar, analytics and a gentle support note.
 * Phase 10: inside OfflineProvider, mood logs waiting on this device show with the Waiting_Marker under Today and in the
 * calendar's day details for their Record_Date, without edit or delete. They are left out of the calendar colours and analytics.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { JournalPanel } from '../components/mood/JournalPanel'
import { MoodAnalytics } from '../components/mood/MoodAnalytics'
import { MoodCalendar } from '../components/mood/MoodCalendar'
import { TodayEntries, WaitingMoodEntry } from '../components/mood/MoodEntries'
import { MoodForm } from '../components/mood/MoodForm'
import { Card, EmptyState, ErrorState, SectionHeader, Skeleton, useToast } from '../components/ui'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { useCycle } from '../lib/hooks/useCycle'
import { useCycleFeatures } from '../lib/hooks/useCycleFeatures'
import { useJournal } from '../lib/hooks/useJournal'
import { useMoodLog } from '../lib/hooks/useMoodLog'
import { useSleepLog } from '../lib/hooks/useSleepLog'
import { cleanMood, sortEntries, SUPPORT_NOTE, type MoodData, type MoodEntry } from '../lib/mood'
import { isQueuedSave } from '../lib/offline/offlineCreate'
import { useOptionalOffline } from '../lib/offline/OfflineProvider'
import type { QueuedEntry } from '../lib/offline/queue'

const pad = (n: number) => String(n).padStart(2, '0')
const nowHHmm = () => {
  const d = new Date()
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
/** shortcut: only the last year of moods is loaded, so the calendar is blank further back; add per-month loading if that matters. */
const HISTORY_DAYS = 365

interface WaitingMood extends MoodEntry {
  clientId: string
}

/**
 * The Current_User's waiting mood logs as entries, one per clientId, in time order (Requirement 13.1).
 * Entries without a Record_Date, with invalid data, or whose record is already listed are left out.
 */
function waitingMoods(queued: readonly QueuedEntry[], listed: ReadonlySet<string>): WaitingMood[] {
  const seen = new Set<string>()
  const out: WaitingMood[] = []
  for (const q of queued) {
    if (q.type !== 'mood_log' || !q.date || seen.has(q.clientId) || listed.has(q.clientId)) continue
    const clean = cleanMood(q.data as Partial<MoodData>)
    if (!clean) continue
    seen.add(q.clientId)
    out.push({ ...clean, id: `waiting:${q.clientId}`, clientId: q.clientId, date: q.date, createdAt: q.queuedAt })
  }
  return sortEntries(out)
}

function Skeletons() {
  return (
    <div role="status" aria-label="Loading your mood journal" className="flex flex-col gap-space-md">
      {[0, 1, 2].map((i) => (
        <Card key={i}>
          <Skeleton className="mb-4 h-5 w-40" />
          <Skeleton className="mb-2 block h-12 w-full" />
          <Skeleton className="block h-12 w-3/4" />
        </Card>
      ))}
    </div>
  )
}

export function MoodJournal() {
  const today = todayISO()
  const toast = useToast()
  const mood = useMoodLog({ from: toISO(addDays(parseISO(today), -HISTORY_DAYS)) })
  const journal = useJournal()
  const sleep = useSleepLog(today)
  const { input, hasData } = useCycle()
  const [date, setDate] = useState(today)
  const sleepHours = useMemo(() => new Map(sleep.entries.map((s) => [s.date, s.durationMin / 60])), [sleep.entries])
  const cycleOn = useCycleFeatures()
  const cycle = cycleOn && hasData ? { lastPeriodStart: input.lastPeriodStart, cycleLength: input.cycleLength, periodLength: input.periodLength } : null
  const offline = useOptionalOffline()
  const queued = offline?.entries
  const waiting = useMemo(() => (queued ? waitingMoods(queued, mood.clientIds) : []), [queued, mood.clientIds])
  const todayWaiting = useMemo(() => waiting.filter((w) => w.date === today), [waiting, today])
  // When a waiting clientId leaves the queue (Replay confirmed or dropped it), re-read so the confirmed record replaces it (Requirement 13.3).
  const queuedIds = useMemo(() => new Set((queued ?? []).filter((q) => q.type === 'mood_log').map((q) => q.clientId)), [queued])
  const prevQueuedIds = useRef<ReadonlySet<string>>(queuedIds)
  const { syncConfirmed } = mood
  useEffect(() => {
    const prev = prevQueuedIds.current
    prevQueuedIds.current = queuedIds
    for (const id of prev) {
      if (!queuedIds.has(id)) {
        void syncConfirmed()
        return
      }
    }
  }, [queuedIds, syncConfirmed])
  const error = mood.error ?? journal.error
  const loading = (mood.loading && mood.entries.length === 0) || (journal.loading && journal.entries.length === 0)
  const retry = () => {
    void mood.reload()
    void journal.reload()
  }
  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Mood &amp; Journal</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">How you feel, and what is on your mind.</p>
      </div>
      {error ? (
        <ErrorState message={`We could not load your mood journal. ${error}`} onRetry={retry} />
      ) : loading ? (
        <Skeletons />
      ) : (
        <div className="grid min-w-0 grid-cols-1 items-start gap-space-md lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-space-md">
            <Card variant="soft" aria-label="How are you feeling">
              <SectionHeader icon="mood" title="How are you feeling?" accent="peach" />
              <MoodForm
                submitLabel="Save mood"
                resetOnSave
                onSubmit={async (v) => {
                  const saved = await mood.add(today, { ...v, time: nowHHmm(), source: 'manual' })
                  if (saved) toast.show(isQueuedSave(saved) ? 'Saved on this device. Waiting to sync.' : 'Mood saved. Thank you for checking in.')
                  return !!saved
                }}
              />
              <div className="mt-space-md">
                <h3 className="mb-2 font-title-md text-title-md text-on-surface">Today</h3>
                {mood.todayEntries.length || todayWaiting.length ? (
                  <>
                    {mood.todayEntries.length > 0 && <TodayEntries entries={mood.todayEntries} onUpdate={mood.update} onRemove={mood.remove} />}
                    {todayWaiting.length > 0 && (
                      <ul aria-label="Today's moods waiting to sync" className={mood.todayEntries.length > 0 ? 'mt-3 flex flex-col gap-3' : 'flex flex-col gap-3'}>
                        {todayWaiting.map((w) => (
                          <li key={w.id} data-testid="waiting-entry" className="min-w-0 rounded-2xl bg-surface-container-low p-3">
                            <WaitingMoodEntry entry={w} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <EmptyState bunny={false} title="No moods yet today" description="Pick how you feel above whenever you are ready." />
                )}
              </div>
            </Card>
            <JournalPanel journal={journal} date={date} today={today} onDate={setDate} />
          </div>
          <div className="flex min-w-0 flex-col gap-space-md">
            <MoodCalendar entries={mood.entries} journal={journal.entries} today={today} onOpenJournal={setDate} waiting={waiting} />
            <MoodAnalytics entries={mood.entries} today={today} cycle={cycle} sleepHours={sleepHours} />
          </div>
        </div>
      )}
      <p className="rounded-3xl bg-lavender/50 px-margin py-space-md font-body-md text-body-md text-on-surface-variant">{SUPPORT_NOTE}</p>
    </>
  )
}
