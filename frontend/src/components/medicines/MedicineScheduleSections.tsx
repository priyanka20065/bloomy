import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { localDay, localHHMM } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import { MEDICINE_LOG_ACTION_ERRORS } from '../../lib/hooks/useMedicines'
import type { AsNeededDraft, DueOccurrence, Medicine, MedicineLog } from '../../lib/medicines'
import { Icon, Skeleton } from '../ui'
import { Card } from '../ui/Card'
import { OccurrenceRow, formatOccurrenceDay, type OccurrenceRowProps } from './OccurrenceRow'

export const AS_NEEDED_MESSAGES = Object.freeze({
  saving: 'Saving as-needed entry…',
  saved: 'As-needed entry saved as taken.',
})

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'
const ERROR_ACTION = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-error px-4 font-label-lg text-label-lg text-on-error-container',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-60 focus-visible:outline-error',
  FOCUS_RING,
)
/** Sage-toned so it never reads as the pink scheduled Mark taken / Mark skipped controls. */
const AS_NEEDED_ACTION = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-tertiary px-4 font-label-lg text-label-lg text-on-tertiary shadow-sm hover:opacity-90',
  'motion-safe:transition-transform motion-safe:active:scale-95',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-60 focus-visible:outline-tertiary',
  FOCUS_RING,
)
const MUTED = 'break-words font-body-sm text-body-sm text-on-surface-variant'

/** List-level state shared by every section: the hook's loading flag, error text, and reload. */
interface ListStateProps {
  loading?: boolean
  error?: string | null
  onRetry?(): void | Promise<void>
  className?: string
}

type OccurrenceHandlers = Pick<OccurrenceRowProps, 'onMark' | 'onEditLog' | 'onUndo' | 'today' | 'disabled'>

export interface OccurrenceSectionProps extends ListStateProps, OccurrenceHandlers {
  occurrences: readonly DueOccurrence[]
}

export interface AsNeededSectionProps extends ListStateProps {
  /** Pass `useMedicines().active`; only active as-needed records are shown. */
  medicines: readonly Medicine[]
  /** Same contract as `useMedicines().logAsNeeded`. */
  onLogAsNeeded(medicine: Medicine, draft: AsNeededDraft): Promise<MedicineLog | null>
  /** Retries the failed entry with its same client id (`useMedicines().retryAction`). */
  onRetryLog?(): Promise<boolean>
  today?: string
  disabled?: boolean
}

interface FrameProps extends ListStateProps {
  title: string
  description: string
  empty: boolean
  emptyText: string
  announcement?: string | null
  children: ReactNode
}

/** Heading, quiet list error with retry, loading, empty, and populated states, plus a polite live region. */
function SectionFrame({ title, description, loading = false, error = null, onRetry, empty, emptyText, announcement, className, children }: FrameProps) {
  const uid = useId()
  const [retrying, setRetrying] = useState(false)

  const retry = async () => {
    if (retrying || onRetry === undefined) return
    setRetrying(true)
    try {
      await onRetry()
    } finally {
      setRetrying(false)
    }
  }

  let body: ReactNode = children
  if (empty && loading) {
    body = (
      <div role="status" aria-label={`Loading ${title}`} className="flex min-w-0 flex-col gap-2">
        <Skeleton className="h-6 w-3/4 motion-reduce:animate-none" />
        <Skeleton className="h-4 w-1/2 motion-reduce:animate-none" />
      </div>
    )
  } else if (empty && error === null) {
    body = (
      <p className="rounded-2xl border border-dashed border-primary-container bg-surface-container-low/60 px-4 py-4 font-body-md text-body-md text-on-surface-variant">
        {emptyText}
      </p>
    )
  } else if (empty) {
    body = null
  }

  return (
    <Card aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-desc`} className={cn('flex min-w-0 flex-col gap-4 !p-space-md sm:!p-space-lg', className)}>
      <div className="min-w-0">
        <h2 id={`${uid}-title`} className="break-words font-headline-sm text-headline-sm text-on-surface">{title}</h2>
        <p id={`${uid}-desc`} className={cn('mt-1', MUTED)}>{description}</p>
      </div>
      {error !== null && (
        <div className="flex min-w-0 flex-col items-start gap-2 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
          <p id={`${uid}-error`} className="break-words font-body-sm text-body-sm">{error}</p>
          {onRetry !== undefined && (
            <button type="button" aria-describedby={`${uid}-error`} aria-disabled={retrying || undefined} className={ERROR_ACTION} onClick={() => void retry()}>
              {retrying ? 'Trying again…' : 'Try again'}
            </button>
          )}
        </div>
      )}
      {body}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement ?? error ?? ''}
      </p>
    </Card>
  )
}

const rowsFor = (occurrences: readonly DueOccurrence[], handlers: OccurrenceHandlers) => occurrences.map((occurrence) => (
  <OccurrenceRow key={occurrence.key} occurrence={occurrence} {...handlers} />
))

/** Today's scheduled routine times with taken, skipped, edit, and undo controls. */
export function MedicineTodaySection({ occurrences, loading, error, onRetry, className, ...handlers }: OccurrenceSectionProps) {
  return (
    <SectionFrame
      title="Today"
      description="Stored routine times for today. Bloomly stores these times and does not send reminders."
      loading={loading}
      error={error}
      onRetry={onRetry}
      className={className}
      empty={occurrences.length === 0}
      emptyText="No scheduled routine times today."
    >
      <ul aria-label="Today's routine times" className="flex min-w-0 flex-col gap-2.5">
        {rowsFor(occurrences, handlers)}
      </ul>
    </SectionFrame>
  )
}

/** Seven Local_Days including today, grouped by day. Future days keep logging disabled. */
export function MedicineUpcomingSection({ occurrences, loading, error, onRetry, className, ...handlers }: OccurrenceSectionProps) {
  const uid = useId()
  const today = handlers.today ?? localDay()
  const groups = new Map<string, DueOccurrence[]>()
  for (const occurrence of occurrences) {
    const group = groups.get(occurrence.date)
    if (group) group.push(occurrence)
    else groups.set(occurrence.date, [occurrence])
  }

  return (
    <SectionFrame
      title="Upcoming"
      description="Stored routine times for the next seven days, including today. Logging opens on each day."
      loading={loading}
      error={error}
      onRetry={onRetry}
      className={className}
      empty={occurrences.length === 0}
      emptyText="No scheduled routine times in the next seven days."
    >
      <div className="flex min-w-0 flex-col gap-5">
        {[...groups].map(([date, items]) => {
          const headingId = `${uid}-${date}`
          const label = formatOccurrenceDay(date)
          return (
            <section key={date} aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2.5">
              <h3 id={headingId} className="break-words font-title-md text-title-md text-on-surface">
                {date === today ? `Today, ${label}` : label}
              </h3>
              <ul aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2.5">
                {rowsFor(items, handlers)}
              </ul>
            </section>
          )
        })}
      </div>
    </SectionFrame>
  )
}

/** One explicit as-needed logging action per active as-needed medicine, separate from scheduled rows. */
export function AsNeededSection({ medicines, onLogAsNeeded, onRetryLog, today, disabled = false, loading, error, onRetry, className }: AsNeededSectionProps) {
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const items = medicines.filter((medicine) => medicine.status === 'active' && medicine.scheduleMode === 'as_needed')

  return (
    <SectionFrame
      title="As-needed medicines"
      description="Save a personal entry for these at any time. As-needed entries are kept apart from scheduled routine times and are not part of the logging summary."
      loading={loading}
      error={error}
      onRetry={onRetry}
      className={className}
      announcement={announcement}
      empty={items.length === 0}
      emptyText="No active as-needed medicines."
    >
      <ul aria-label="Active as-needed medicines" className="flex min-w-0 flex-col gap-2.5">
        {items.map((medicine) => (
          <AsNeededRow
            key={medicine.id}
            medicine={medicine}
            today={today}
            disabled={disabled}
            onLogAsNeeded={onLogAsNeeded}
            onRetryLog={onRetryLog}
            announce={setAnnouncement}
          />
        ))}
      </ul>
    </SectionFrame>
  )
}

function AsNeededRow({ medicine, today, disabled, onLogAsNeeded, onRetryLog, announce }: {
  medicine: Medicine
  today?: string
  disabled: boolean
  onLogAsNeeded: AsNeededSectionProps['onLogAsNeeded']
  onRetryLog?: AsNeededSectionProps['onRetryLog']
  announce(message: string): void
}) {
  const uid = useId()
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const runningRef = useRef(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [focusTick, setFocusTick] = useState(0)

  // A settled retry removes the error controls; keep focus in this row instead of on the body.
  useEffect(() => {
    if (focusTick === 0) return
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || active === document.body || !active.isConnected) buttonRef.current?.focus()
  }, [focusTick])

  const run = async (attempt: () => Promise<boolean>) => {
    if (runningRef.current || disabled) return
    runningRef.current = true
    setPending(true)
    setFailed(false)
    announce(AS_NEEDED_MESSAGES.saving)
    let ok = false
    try {
      ok = await attempt()
    } catch {
      ok = false
    } finally {
      runningRef.current = false
      setPending(false)
    }
    if (ok) setSavedAt(localHHMM())
    setFailed(!ok)
    announce(ok ? AS_NEEDED_MESSAGES.saved : MEDICINE_LOG_ACTION_ERRORS.logAsNeeded)
    setFocusTick((value) => value + 1)
  }

  const logNow = () => run(async () => {
    const draft: AsNeededDraft = { date: today ?? localDay(), status: 'taken', loggedAt: new Date().toISOString() }
    return (await onLogAsNeeded(medicine, draft)) !== null
  })
  const locked = disabled || pending

  return (
    <li aria-labelledby={`${uid}-name`} aria-busy={pending || undefined} className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-low p-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 grow basis-40">
          <p id={`${uid}-name`} className="break-words font-title-md text-title-md text-on-surface">{medicine.name}</p>
          <p className={MUTED}>
            {medicine.kind === 'supplement' ? 'Supplement' : 'Medicine'} <span aria-hidden="true">·</span> No routine time
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sage px-2.5 py-1 font-label-md text-label-md text-on-surface">
          <Icon name="event_repeat" className="text-[16px]" />
          As needed
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button ref={buttonRef} type="button" aria-disabled={locked || undefined} className={AS_NEEDED_ACTION} onClick={() => void logNow()}>
          <Icon name="add" className="text-[18px]" />
          {pending ? 'Saving…' : 'Log taken now'} <span className="sr-only">for {medicine.name}</span>
        </button>
        {savedAt !== null && <p className={MUTED}>Last entry saved at {savedAt}.</p>}
      </div>
      {failed && (
        <div className="flex min-w-0 flex-col gap-2 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
          <p id={`${uid}-error`} className="break-words font-body-sm text-body-sm">{MEDICINE_LOG_ACTION_ERRORS.logAsNeeded}</p>
          <div className="flex flex-wrap gap-2">
            {onRetryLog !== undefined && (
              <button type="button" aria-describedby={`${uid}-error`} aria-disabled={locked || undefined} className={ERROR_ACTION} onClick={() => void run(onRetryLog)}>
                Try again
              </button>
            )}
            <button type="button" aria-describedby={`${uid}-error`} className={ERROR_ACTION} onClick={() => { setFailed(false); setFocusTick((value) => value + 1) }}>
              Dismiss
            </button>
          </div>
        </div>
      )}
    </li>
  )
}
