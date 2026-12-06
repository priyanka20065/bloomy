import { DailyCheckIn as DailyCheckInSurface } from '../components/wellness/DailyCheckIn'
import { ErrorState, Skeleton } from '../components/ui'
import { useDailyCheckIn } from '../lib/hooks/useDailyCheckIn'

/**
 * Check_In_Screen at /buddy/daily-check-in (Requirements 1.4, 11.1, 11.6, 11.8, 13.4, 16.1). Wires
 * `useDailyCheckIn` for today to the hub-neutral check-in surface. The header title and back button come
 * from `headerFor` in lib/nav.ts; this page owns the h2.
 *
 * States: loading (today's `wellness_log` in flight), load error (with Try again that reloads), then the
 * surface, which shows the saved-today indicator, the save result, and a Try again that re-sends the kept
 * values after a failed save.
 */
export const DAILY_CHECK_IN_INTRO =
  'Take a quiet moment for yourself. This is a personal reflection, not a medical assessment.'
export const LOADING_CHECK_IN = 'Loading your check-in…'

export function DailyCheckIn() {
  const checkIn = useDailyCheckIn()

  return (
    <section aria-labelledby="daily-check-in-heading" className="flex min-w-0 flex-col gap-space-md">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id="daily-check-in-heading"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          Daily Check-in
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{DAILY_CHECK_IN_INTRO}</p>
      </div>

      {checkIn.loading ? (
        <div role="status" className="flex min-w-0 flex-col gap-3 rounded-xl bg-surface-container-lowest p-space-lg">
          <span className="sr-only">{LOADING_CHECK_IN}</span>
          <Skeleton className="h-6 w-40 motion-reduce:animate-none" />
          <Skeleton className="h-11 w-full motion-reduce:animate-none" />
          <Skeleton className="h-11 w-full motion-reduce:animate-none" />
          <Skeleton className="h-24 w-full motion-reduce:animate-none" />
        </div>
      ) : checkIn.error ? (
        <div className="[&_button]:min-h-11 motion-reduce:[&_button]:transition-none">
          <ErrorState message={checkIn.error} onRetry={() => void checkIn.reload()} />
        </div>
      ) : (
        <DailyCheckInSurface
          value={checkIn.value}
          draft={checkIn.draft}
          savedToday={checkIn.savedToday}
          saving={checkIn.saving}
          saveError={checkIn.saveError}
          canRetry={checkIn.canRetry}
          onSave={checkIn.save}
          onRetry={checkIn.retry}
        />
      )}
    </section>
  )
}
