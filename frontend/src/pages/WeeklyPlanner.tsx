/**
 * Planner_Screen at /life/weekly-planner (Requirements 9.7, 9.8, 10.1–10.3, 16.3). `usePlanner` loads the week
 * (defaulting to the week containing today) and groups the read-only references by day through
 * `groupPlannerReferences`; this page only composes the states. The header title and back button come from
 * `headerFor` in lib/nav.ts.
 */
import { useState, type ReactNode } from 'react'
import { FocusEditor } from '../components/planner/FocusEditor'
import { WeekGrid } from '../components/planner/WeekGrid'
import { WeekHeader } from '../components/planner/WeekHeader'
import { ErrorState, Skeleton } from '../components/ui'
import { usePlanner } from '../lib/hooks/usePlanner'

export const PLANNER_PAGE_COPY = Object.freeze({
  intro: 'See your week at a glance. Your tasks, appointments, habits, and notes show on their days.',
  loading: 'Loading your week…',
  loadError: 'We could not load your week. Try again.',
  partial: 'Some items for this week could not be loaded. What did load is shown below.',
  emptyWeek: 'Your week is open. Add a plan or a task to any day when you are ready.',
})

/** Outcome text for the page polite live region. It never includes focus, plan, or task text. */
export const PLANNER_ANNOUNCEMENTS = Object.freeze({
  focus: 'Focus saved.',
  added: 'Plan added.',
  updated: 'Plan saved.',
  toggled: 'Plan updated.',
  removed: 'Plan removed.',
  task: 'Task added.',
  retried: 'Saved.',
})

const NOTICE_BUTTON =
  'min-h-11 rounded-full border border-current px-space-md font-label-lg text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

function Notice({ tone, message, children }: { tone: 'quiet' | 'error'; message: string; children: ReactNode }) {
  const toneClass = tone === 'error'
    ? 'border-error/40 bg-error-container text-on-error-container'
    : 'border-hairline bg-surface-container-low text-on-surface-variant'
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={`flex min-w-0 flex-col gap-space-sm rounded-2xl border p-space-md sm:flex-row sm:items-center sm:justify-between ${toneClass}`}
    >
      <p className="min-w-0 break-words font-body-md text-body-md">{message}</p>
      <div className="flex shrink-0 flex-wrap gap-2">{children}</div>
    </div>
  )
}

export function WeeklyPlanner() {
  const planner = usePlanner()
  const [announcement, setAnnouncement] = useState<string | null>(null)

  /** Passes a hook write through unchanged, announcing a fixed outcome line only when it succeeds. */
  const announced = <A extends unknown[], R>(fn: (...args: A) => Promise<R>, message: string) =>
    async (...args: A): Promise<R> => {
      setAnnouncement(null)
      const result = await fn(...args)
      if (result) setAnnouncement(message)
      return result
    }

  const failedLists = Object.keys(planner.errors).length
  // Six lists load: the planner note and five reference lists. Only a total failure replaces the week.
  const fullError = !planner.loading && planner.errors.note !== undefined && failedLists === 6
  const partial = !planner.loading && failedLists > 0 && !fullError
  const emptyWeek =
    !planner.loading && failedLists === 0 &&
    planner.days.every((d) => d.tasks.length + d.appointments.length + d.habits.length + d.notes.length + d.blocks.length === 0)
  // A failed list request clears any earlier outcome text, so no stale success remains announced.
  const liveMessage = failedLists > 0 ? '' : announcement ?? ''
  const reload = () => {
    setAnnouncement(null)
    void planner.reload()
  }

  let content: ReactNode
  if (planner.loading) {
    content = (
      <div role="status" aria-label={PLANNER_PAGE_COPY.loading} className="flex min-w-0 flex-col gap-3 rounded-3xl bg-surface-container-lowest p-space-lg shadow-glow">
        <Skeleton className="h-6 w-48 max-w-full motion-reduce:animate-none" />
        <Skeleton className="h-20 w-full motion-reduce:animate-none" />
        <Skeleton className="h-32 w-full motion-reduce:animate-none" />
        <span className="sr-only">{PLANNER_PAGE_COPY.loading}</span>
      </div>
    )
  } else if (fullError) {
    content = (
      <div className="[&_button]:min-h-11 motion-reduce:[&_button]:transition-none">
        <ErrorState message={PLANNER_PAGE_COPY.loadError} onRetry={reload} />
      </div>
    )
  } else {
    content = (
      <>
        {partial && (
          <Notice tone="quiet" message={PLANNER_PAGE_COPY.partial}>
            <button type="button" className={NOTICE_BUTTON} onClick={reload}>
              Try again
            </button>
          </Notice>
        )}
        <FocusEditor
          key={planner.weekStart}
          focus={planner.focus}
          pending={planner.pending}
          onSave={announced(planner.saveFocus, PLANNER_ANNOUNCEMENTS.focus)}
        />
        {emptyWeek && <p className="break-words font-body-md text-body-md text-on-surface-variant">{PLANNER_PAGE_COPY.emptyWeek}</p>}
        <WeekGrid
          days={planner.days}
          pending={planner.pending}
          onToggleBlock={announced(planner.toggleBlock, PLANNER_ANNOUNCEMENTS.toggled)}
          onUpdateBlock={announced(planner.updateBlock, PLANNER_ANNOUNCEMENTS.updated)}
          onRemoveBlock={announced(planner.removeBlock, PLANNER_ANNOUNCEMENTS.removed)}
          onAddBlock={announced(planner.addBlock, PLANNER_ANNOUNCEMENTS.added)}
          onQuickAddTask={announced(planner.quickAddTask, PLANNER_ANNOUNCEMENTS.task)}
        />
      </>
    )
  }

  return (
    <section aria-labelledby="weekly-planner-heading" className="flex min-w-0 flex-col gap-space-lg">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="weekly-planner-heading" className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">
          Weekly Planner
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{PLANNER_PAGE_COPY.intro}</p>
      </div>
      <WeekHeader
        weekStart={planner.weekStart}
        isThisWeek={planner.isThisWeek}
        onPrev={planner.prevWeek}
        onNext={planner.nextWeek}
        onThisWeek={planner.goToThisWeek}
      />
      {planner.actionError !== null && (
        <Notice tone="error" message={planner.actionError}>
          {planner.canRetry && (
            <button type="button" className={NOTICE_BUTTON} onClick={() => void announced(planner.retry, PLANNER_ANNOUNCEMENTS.retried)()}>
              Try again
            </button>
          )}
          <button type="button" className={NOTICE_BUTTON} onClick={planner.clearActionError}>
            Dismiss
          </button>
        </Notice>
      )}
      {content}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>
    </section>
  )
}
