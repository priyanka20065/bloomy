import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  addCalendarDays,
  compareLocalDays,
  localDay,
  localHHMM,
  parseLocalDate,
} from '../../lib/careTime'
import { cn } from '../../lib/cn'
import {
  MEDICINE_LOG_ACTION_ERRORS,
  MEDICINE_LOG_WINDOW_DAYS,
  MEDICINE_LOGS_LOAD_ERROR,
} from '../../lib/hooks/useMedicines'
import {
  MEDICINE_LIMITS,
  scheduledClientId,
  type ISODate,
  type Medicine,
  type MedicineKind,
  type MedicineLog,
  type MedicineLogPatch,
  type MedicineLogStatus,
} from '../../lib/medicines'
import { CareDialog } from '../care/CareDialog'
import { Card, Icon, Skeleton } from '../ui'

/** Fixed, factual introduction. It describes the logs and never interprets them. */
export const MEDICINE_HISTORY_DESCRIPTION =
  'Your personal logs, shown as you saved them. Bloomly does not interpret them.'

/** Polite live-region text. It never names a medicine or repeats a note. */
export const MEDICINE_HISTORY_ANNOUNCEMENTS = Object.freeze({
  updated: 'Personal log updated.',
  removed: 'Personal log removed. Its routine time is now not logged.',
})

export const MEDICINE_HISTORY_DATE_ERRORS = Object.freeze({
  invalid: 'Enter a date as YYYY-MM-DD.',
  future: 'Choose today or an earlier date. Future dates have no personal logs.',
})

const AS_NEEDED_READ_ONLY = 'As-needed entries are shown as saved and cannot be changed here.'
const UNKNOWN_MEDICINE = 'Medicine record unavailable'

export interface MedicineHistoryProps {
  /** Server-confirmed logs grouped by Record_Date, newest date first (`useMedicines().history`). */
  history: ReadonlyMap<ISODate, readonly MedicineLog[]>
  /** Every saved medicine, active or archived, used only to show names and kinds. */
  medicines: readonly Medicine[]
  /** Loads and merges an older, non-future range without discarding loaded pages. */
  loadHistory(from: ISODate, to: ISODate): Promise<void>
  logsLoading: boolean
  logsError: string | null
  /** Reloads the hook's rolling log window. */
  reloadLogs(): Promise<void>
  /** Updates one existing scheduled log. */
  editLog(log: MedicineLog, patch: MedicineLogPatch): Promise<MedicineLog | null>
  /** Deletes one existing scheduled log. */
  undo(log: MedicineLog): Promise<boolean>
  className?: string
}

interface RangeRequest {
  from: ISODate
  to: ISODate
  settled: boolean
  rejected: boolean
}

interface UndoFailure {
  logId: string
  message: string
}

const KIND_LABEL: Record<MedicineKind, string> = {
  medicine: 'Medicine',
  supplement: 'Supplement',
}

const STATUS_LABEL: Record<MedicineLogStatus, string> = {
  taken: 'Taken',
  skipped: 'Skipped',
}

const STATUS_ICON: Record<MedicineLogStatus, string> = {
  taken: 'check_circle',
  skipped: 'do_not_disturb_on',
}

const STATUS_CHIP: Record<MedicineLogStatus, string> = {
  taken: 'bg-tertiary-fixed text-on-tertiary-fixed-variant',
  skipped: 'bg-secondary-fixed text-on-secondary-fixed-variant',
}

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const ACTION_BASE = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-4 font-label-lg text-label-lg',
  'motion-safe:transition-transform motion-safe:active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
  FOCUS_RING,
)
const PRIMARY_ACTION = cn(ACTION_BASE, 'bg-primary text-on-primary shadow-sm hover:opacity-90')
const SECONDARY_ACTION = cn(
  ACTION_BASE,
  'border border-primary-container bg-surface-container-lowest text-secondary hover:bg-blush',
)
const ERROR_ACTION = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-error px-4 font-label-lg text-label-lg text-on-error-container',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error',
)
const MUTED = 'font-body-sm text-body-sm text-on-surface-variant'
const FIELD = cn(
  'min-h-11 w-full min-w-0 rounded-2xl border border-outline-variant bg-surface-container-lowest px-4 py-2 font-body-md text-body-md text-on-surface',
  FOCUS_RING,
)

/**
 * True only for a log whose client id is its exact Scheduled_Client_Id. `editLog` and `undo`
 * accept only these logs, so every other entry (as-needed) is shown read-only.
 */
export function isScheduledLog(log: MedicineLog): boolean {
  if (log.scheduledTime === undefined) return false
  try {
    return scheduledClientId(log.medicineId, log.date, log.scheduledTime) === log.clientId
  } catch {
    return false
  }
}

/** English long date for a Local_Day, for example "Monday, June 3, 2024". */
export function formatHistoryDay(date: string): string {
  const parts = parseLocalDate(date)
  if (parts === null) return date
  const value = new Date(2000, 0, 1)
  value.setFullYear(parts.year, parts.month - 1, parts.day)
  return value.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

const loggedAtText = (log: MedicineLog): string | null => {
  const instant = new Date(log.loggedAt)
  if (Number.isNaN(instant.getTime())) return null
  const time = localHHMM(instant)
  return localDay(instant) === log.date
    ? `Logged at ${time}`
    : `Logged on ${formatHistoryDay(localDay(instant))} at ${time}`
}

const earlier = (left: ISODate, right: ISODate): ISODate =>
  compareLocalDays(left, right) < 0 ? left : right

/**
 * Date-grouped Medicine_Log history for the Medicines page.
 *
 * It shows saved logs only, newest date first, with date navigation and older-range loading.
 * Scheduled logs offer edit and undo for today and past dates; as-needed entries stay read-only.
 * The component never creates a log and never navigates to a future date.
 */
export function MedicineHistory({
  history,
  medicines,
  loadHistory,
  logsLoading,
  logsError,
  reloadLogs,
  editLog,
  undo,
  className,
}: MedicineHistoryProps) {
  const uid = useId()
  const titleId = `${uid}-title`
  const descriptionId = `${uid}-description`
  const dateInputId = `${uid}-date`
  const dateErrorId = `${uid}-date-error`
  const dateHintId = `${uid}-date-hint`
  const loadErrorId = `${uid}-load-error`
  const headingRef = useRef<HTMLHeadingElement>(null)
  const runningRef = useRef(false)
  const requestRef = useRef<RangeRequest | null>(null)

  const today = localDay() as ISODate
  const [coveredFrom, setCoveredFrom] = useState<ISODate>(
    () => addCalendarDays(localDay(), 1 - MEDICINE_LOG_WINDOW_DAYS) as ISODate,
  )
  const [selected, setSelected] = useState<ISODate | null>(null)
  const [dateInput, setDateInput] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)
  const [request, setRequest] = useState<RangeRequest | null>(null)
  const [editing, setEditing] = useState<MedicineLog | null>(null)
  const [editPending, setEditPending] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [busyLogId, setBusyLogId] = useState<string | null>(null)
  const [undoFailure, setUndoFailure] = useState<UndoFailure | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const medicineById = useMemo(
    () => new Map(medicines.map((medicine) => [medicine.id, medicine])),
    [medicines],
  )

  const requestFailed = request !== null
    && request.settled
    && !logsLoading
    && (request.rejected || logsError !== null)
  const requestPending = request !== null && !requestFailed

  // A range counts as loaded only after its request settles without a list error.
  useEffect(() => {
    if (request === null || !request.settled || request.rejected) return
    if (logsLoading || logsError !== null) return
    setCoveredFrom((current) => earlier(request.from, current))
    requestRef.current = null
    setRequest(null)
    setAnnouncement(
      `Personal logs loaded from ${formatHistoryDay(request.from)} to ${formatHistoryDay(request.to)}.`,
    )
  }, [request, logsLoading, logsError])

  const startRequest = async (from: ISODate, to: ISODate): Promise<void> => {
    const current = requestRef.current
    if (current !== null && !current.settled) return
    const next: RangeRequest = { from, to, settled: false, rejected: false }
    requestRef.current = next
    setRequest(next)
    setAnnouncement('')

    let rejected = false
    try {
      await loadHistory(from, to)
    } catch {
      rejected = true
    }
    if (requestRef.current !== next) return
    const settled: RangeRequest = { ...next, settled: true, rejected }
    requestRef.current = settled
    setRequest(settled)
  }

  const olderFrom = addCalendarDays(coveredFrom, -MEDICINE_LOG_WINDOW_DAYS) as ISODate
  const olderTo = addCalendarDays(coveredFrom, -1) as ISODate
  const loadOlder = () => {
    if (!requestPending) void startRequest(olderFrom, olderTo)
  }

  const goToDate = (date: ISODate) => {
    setSelected(date)
    setDateInput(date)
    setDateError(null)
    setUndoFailure(null)
    if (compareLocalDays(date, coveredFrom) < 0 && !requestPending) {
      void startRequest(date, addCalendarDays(coveredFrom, -1) as ISODate)
    }
  }

  const submitDate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = dateInput.trim()
    if (parseLocalDate(value) === null) {
      setDateError(MEDICINE_HISTORY_DATE_ERRORS.invalid)
      return
    }
    if (compareLocalDays(value, today) > 0) {
      setDateError(MEDICINE_HISTORY_DATE_ERRORS.future)
      return
    }
    goToDate(value as ISODate)
  }

  const showAll = () => {
    setSelected(null)
    setDateInput('')
    setDateError(null)
  }

  const navBase = selected ?? today
  const atToday = selected !== null && compareLocalDays(selected, today) >= 0
  const goPrevious = () => goToDate(addCalendarDays(navBase, -1) as ISODate)
  const goNext = () => {
    if (selected === null || atToday) return
    goToDate(addCalendarDays(selected, 1) as ISODate)
  }

  const retryLoad = () => {
    setAnnouncement('')
    if (requestFailed && request !== null) {
      void startRequest(request.from, request.to)
      return
    }
    void reloadLogs()
  }

  const openEdit = (log: MedicineLog) => {
    if (runningRef.current) return
    setUndoFailure(null)
    setEditError(null)
    setEditing(log)
  }

  const closeEdit = () => {
    if (editPending) return
    setEditing(null)
    setEditError(null)
  }

  const saveEdit = async (patch: MedicineLogPatch): Promise<void> => {
    const log = editing
    if (log === null || runningRef.current) return
    runningRef.current = true
    setEditPending(true)
    setEditError(null)
    setAnnouncement('')

    let saved: MedicineLog | null = null
    try {
      saved = await editLog(log, patch)
    } catch {
      saved = null
    } finally {
      runningRef.current = false
      setEditPending(false)
    }

    if (saved !== null) {
      setEditing(null)
      setAnnouncement(MEDICINE_HISTORY_ANNOUNCEMENTS.updated)
    } else {
      setEditError(MEDICINE_LOG_ACTION_ERRORS.editLog)
    }
  }

  const runUndo = async (log: MedicineLog): Promise<void> => {
    if (runningRef.current) return
    runningRef.current = true
    setBusyLogId(log.id)
    setUndoFailure(null)
    setAnnouncement('')

    let removed = false
    try {
      removed = await undo(log)
    } catch {
      removed = false
    } finally {
      runningRef.current = false
      setBusyLogId(null)
    }

    if (removed) {
      setAnnouncement(MEDICINE_HISTORY_ANNOUNCEMENTS.removed)
      headingRef.current?.focus()
    } else {
      setUndoFailure({ logId: log.id, message: MEDICINE_LOG_ACTION_ERRORS.undo })
    }
  }

  const locked = busyLogId !== null || editPending
  const groups = [...history.entries()].filter(([date]) => compareLocalDays(date, today) <= 0)
  const hasLogs = groups.some(([, logs]) => logs.length > 0)

  const renderGroup = (date: ISODate, logs: readonly MedicineLog[]) => {
    const headingId = `${uid}-day-${date}`
    return (
      <section key={date} aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
        <h3 id={headingId} className="break-words font-title-md text-title-md font-bold text-on-surface">
          {date === today ? `Today, ${formatHistoryDay(date)}` : formatHistoryDay(date)}
        </h3>
        <ul aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2.5">
          {logs.map((log) => (
            <HistoryLogRow
              key={log.id}
              log={log}
              medicine={medicineById.get(log.medicineId)}
              today={today}
              busy={busyLogId === log.id}
              locked={locked}
              failure={undoFailure?.logId === log.id ? undoFailure.message : null}
              onEdit={() => openEdit(log)}
              onUndo={() => void runUndo(log)}
              onDismissFailure={() => setUndoFailure(null)}
            />
          ))}
        </ul>
      </section>
    )
  }

  let body: ReactNode
  if (!hasLogs && logsLoading && request === null) {
    body = <HistoryLoading label="Loading your medicine history" />
  } else if (!hasLogs && logsError !== null && request === null) {
    body = (
      <div className="flex min-w-0 flex-col items-start gap-3 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
        <p className="break-words font-body-md text-body-md">{logsError}</p>
        <button type="button" className={ERROR_ACTION} onClick={retryLoad}>
          Try again
        </button>
      </div>
    )
  } else {
    const loadError = requestFailed || logsError !== null
      ? (logsError ?? MEDICINE_LOGS_LOAD_ERROR)
      : null
    let content: ReactNode

    if (selected === null) {
      content = hasLogs ? (
        <div className="flex min-w-0 flex-col gap-5">
          {groups.filter(([, logs]) => logs.length > 0).map(([date, logs]) => renderGroup(date, logs))}
        </div>
      ) : requestPending ? (
        <HistoryLoading label="Loading older personal logs" />
      ) : (
        <div className="flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-dashed border-primary-container bg-surface-container-low/60 px-4 py-4">
          <p className="font-title-md text-title-md font-bold text-on-surface">No personal logs yet</p>
          <p className={MUTED}>
            No personal logs are saved from {formatHistoryDay(coveredFrom)} to today. Logs you save
            from Today or Upcoming appear here.
          </p>
        </div>
      )
    } else {
      const notLoaded = compareLocalDays(selected, coveredFrom) < 0
      const dayLogs = history.get(selected) ?? []
      if (notLoaded && requestPending) {
        content = <HistoryLoading label={`Loading personal logs for ${formatHistoryDay(selected)}`} />
      } else if (notLoaded && dayLogs.length === 0) {
        content = (
          <div className="flex min-w-0 flex-col items-start gap-2">
            <p className={MUTED}>Personal logs for {formatHistoryDay(selected)} are not loaded yet.</p>
            {!requestFailed && (
              <button
                type="button"
                className={SECONDARY_ACTION}
                onClick={() => void startRequest(selected, addCalendarDays(coveredFrom, -1) as ISODate)}
              >
                Load logs for this date
              </button>
            )}
          </div>
        )
      } else if (dayLogs.length === 0) {
        content = (
          <div className="flex min-w-0 flex-col items-start gap-1 rounded-2xl border border-dashed border-primary-container bg-surface-container-low/60 px-4 py-4">
            <p className="break-words font-title-md text-title-md font-bold text-on-surface">
              {formatHistoryDay(selected)}
            </p>
            <p className={MUTED}>No personal logs are saved for this date.</p>
          </div>
        )
      } else {
        content = renderGroup(selected, dayLogs)
      }
    }

    body = (
      <div className="flex min-w-0 flex-col gap-4">
        <nav aria-label="History dates" className="flex min-w-0 flex-col gap-3">
          <form onSubmit={submitDate} noValidate className="flex min-w-0 flex-wrap items-end gap-2">
            <div className="flex min-w-0 grow basis-48 flex-col gap-1">
              <label htmlFor={dateInputId} className="font-label-md text-label-md text-on-surface">
                Choose a date
              </label>
              <input
                id={dateInputId}
                type="date"
                max={today}
                value={dateInput}
                aria-invalid={dateError !== null || undefined}
                aria-describedby={dateError !== null ? `${dateHintId} ${dateErrorId}` : dateHintId}
                className={FIELD}
                onChange={(event) => {
                  setDateInput(event.target.value)
                  setDateError(null)
                }}
              />
              <p id={dateHintId} className={MUTED}>Today or an earlier date.</p>
              {dateError !== null && (
                <p id={dateErrorId} className="break-words font-body-sm text-body-sm text-error">
                  {dateError}
                </p>
              )}
            </div>
            <button type="submit" className={PRIMARY_ACTION}>
              Show date
            </button>
          </form>
          <div className="flex min-w-0 flex-wrap gap-2">
            <button type="button" className={SECONDARY_ACTION} onClick={goPrevious}>
              <Icon name="chevron_left" className="text-[18px]" />
              Previous day
            </button>
            <button
              type="button"
              className={SECONDARY_ACTION}
              aria-disabled={selected === null || atToday || undefined}
              onClick={goNext}
            >
              Next day
              <Icon name="chevron_right" className="text-[18px]" />
            </button>
            <button type="button" className={SECONDARY_ACTION} onClick={() => goToDate(today)}>
              Today
            </button>
            <button
              type="button"
              className={SECONDARY_ACTION}
              aria-pressed={selected === null}
              onClick={showAll}
            >
              All loaded dates
            </button>
          </div>
        </nav>

        {loadError !== null && (
          <div className="flex min-w-0 flex-col items-start gap-2 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
            <p id={loadErrorId} className="break-words font-body-sm text-body-sm">{loadError}</p>
            <button
              type="button"
              aria-describedby={loadErrorId}
              aria-disabled={requestPending || undefined}
              className={ERROR_ACTION}
              onClick={() => {
                if (!requestPending) retryLoad()
              }}
            >
              Try again
            </button>
          </div>
        )}

        {content}

        {selected === null && (
          <div className="flex min-w-0 flex-col items-start gap-2 border-t border-hairline pt-3">
            <p className={MUTED}>
              Showing personal logs from {formatHistoryDay(coveredFrom)} to today.
            </p>
            <button
              type="button"
              className={SECONDARY_ACTION}
              aria-disabled={requestPending || undefined}
              aria-describedby={`${uid}-older-hint`}
              onClick={loadOlder}
            >
              {requestPending ? 'Loading older logs…' : 'Load older logs'}
            </button>
            <p id={`${uid}-older-hint`} className="sr-only">
              Loads {formatHistoryDay(olderFrom)} to {formatHistoryDay(olderTo)}.
            </p>
          </div>
        )}
      </div>
    )
  }

  const liveMessage = undoFailure?.message
    ?? (requestFailed || logsError !== null ? '' : announcement)

  return (
    <Card aria-labelledby={titleId} aria-describedby={descriptionId} className={cn('flex min-w-0 flex-col gap-4', className)}>
      <div className="min-w-0">
        <h2
          ref={headingRef}
          id={titleId}
          tabIndex={-1}
          className="break-words rounded-lg font-headline-sm text-headline-sm text-on-surface focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          History
        </h2>
        <p id={descriptionId} className={cn('mt-1', MUTED)}>
          {MEDICINE_HISTORY_DESCRIPTION}
        </p>
      </div>
      {body}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>
      {editing !== null && (
        <LogEditDialog
          log={editing}
          medicineName={medicineById.get(editing.medicineId)?.name ?? UNKNOWN_MEDICINE}
          pending={editPending}
          error={editError}
          onClose={closeEdit}
          onSave={(patch) => void saveEdit(patch)}
        />
      )}
    </Card>
  )
}

function HistoryLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex min-w-0 flex-col gap-2">
      <Skeleton className="h-6 w-3/4 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-1/2 motion-reduce:animate-none" />
      <span className="sr-only">{label}…</span>
    </div>
  )
}

function HistoryLogRow({
  log,
  medicine,
  today,
  busy,
  locked,
  failure,
  onEdit,
  onUndo,
  onDismissFailure,
}: {
  log: MedicineLog
  medicine: Medicine | undefined
  today: ISODate
  busy: boolean
  locked: boolean
  failure: string | null
  onEdit(): void
  onUndo(): void
  onDismissFailure(): void
}) {
  const failureId = useId()
  const scheduled = isScheduledLog(log)
  const future = compareLocalDays(log.date, today) > 0
  const name = medicine?.name ?? UNKNOWN_MEDICINE
  const timeText = scheduled
    ? `Routine time ${log.scheduledTime}`
    : log.scheduledTime !== undefined
      ? `As-needed entry · Time ${log.scheduledTime}`
      : 'As-needed entry'
  const context = `${name}, ${formatHistoryDay(log.date)}${log.scheduledTime ? ` at ${log.scheduledTime}` : ''}`
  const logged = loggedAtText(log)

  return (
    <li
      data-log-id={log.id}
      aria-busy={busy || undefined}
      className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-low p-3"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 grow basis-40">
          <p className="break-words font-title-md text-title-md text-on-surface">{name}</p>
          <p className={MUTED}>
            {medicine !== undefined && (
              <>
                {KIND_LABEL[medicine.kind]} <span aria-hidden="true">·</span>{' '}
              </>
            )}
            {timeText}
          </p>
          {logged !== null && <p className={MUTED}>{logged}</p>}
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-label-md text-label-md',
            STATUS_CHIP[log.status],
          )}
        >
          <Icon name={STATUS_ICON[log.status]} className="text-[16px]" />
          <span className="sr-only">Personal log status:</span>{' '}
          {STATUS_LABEL[log.status]}
        </span>
      </div>

      {log.note !== undefined && log.note.length > 0 && (
        <div className="min-w-0 rounded-xl bg-surface-container-lowest px-3 py-2">
          <p className="font-label-sm text-label-sm text-on-surface-variant">Your note</p>
          <p className="whitespace-pre-wrap break-words font-body-md text-body-md text-on-surface">
            {log.note}
          </p>
        </div>
      )}

      {scheduled && !future ? (
        <div className="flex min-w-0 flex-wrap gap-2">
          <button
            type="button"
            className={SECONDARY_ACTION}
            aria-disabled={locked || undefined}
            onClick={() => {
              if (!locked) onEdit()
            }}
          >
            Edit <span className="sr-only">personal log for {context}</span>
          </button>
          <button
            type="button"
            className={SECONDARY_ACTION}
            aria-disabled={locked || undefined}
            aria-describedby={failure !== null ? failureId : undefined}
            onClick={() => {
              if (!locked) onUndo()
            }}
          >
            Undo <span className="sr-only">personal log for {context}</span>
          </button>
        </div>
      ) : (
        <p className={MUTED}>
          {scheduled ? 'Future dates cannot be logged or changed.' : AS_NEEDED_READ_ONLY}
        </p>
      )}

      {failure !== null && (
        <div className="flex min-w-0 flex-col items-start gap-2 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
          <p id={failureId} className="break-words font-body-sm text-body-sm">{failure}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={ERROR_ACTION}
              aria-describedby={failureId}
              aria-disabled={locked || undefined}
              onClick={() => {
                if (!locked) onUndo()
              }}
            >
              Try again
            </button>
            <button
              type="button"
              className={ERROR_ACTION}
              aria-describedby={failureId}
              onClick={onDismissFailure}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function LogEditDialog({
  log,
  medicineName,
  pending,
  error,
  onClose,
  onSave,
}: {
  log: MedicineLog
  medicineName: string
  pending: boolean
  error: string | null
  onClose(): void
  onSave(patch: MedicineLogPatch): void
}) {
  const uid = useId()
  const formId = `${uid}-form`
  const noteId = `${uid}-note`
  const noteHintId = `${uid}-note-hint`
  const [status, setStatus] = useState<MedicineLogStatus>(log.status)
  const [note, setNote] = useState(log.note ?? '')

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    // A blank note removes the saved note; any other text is kept exactly as typed.
    onSave({ status, note: note.trim().length === 0 ? undefined : note })
  }

  return (
    <CareDialog
      title="Edit personal log"
      description={`${medicineName} · ${formatHistoryDay(log.date)} · Routine time ${log.scheduledTime ?? ''}`}
      onClose={onClose}
      pending={pending}
      error={error}
      status={pending ? 'Saving personal log…' : undefined}
      actions={
        <>
          <button type="button" className={SECONDARY_ACTION} disabled={pending} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            className={PRIMARY_ACTION}
            aria-disabled={pending || undefined}
          >
            {pending ? 'Saving…' : 'Save log'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4">
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="font-label-md text-label-md text-on-surface">Status</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {(['taken', 'skipped'] as const).map((value) => (
              <label
                key={value}
                className={cn(
                  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 font-label-lg text-label-lg focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary',
                  status === value
                    ? 'border-primary bg-primary-fixed text-on-surface'
                    : 'border-primary-container bg-surface-container-lowest text-secondary',
                )}
              >
                <input
                  type="radio"
                  name={`${uid}-status`}
                  value={value}
                  checked={status === value}
                  disabled={pending}
                  className="h-4 w-4 accent-primary"
                  onChange={() => setStatus(value)}
                />
                {STATUS_LABEL[value]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={noteId} className="font-label-md text-label-md text-on-surface">
            Note (optional)
          </label>
          <textarea
            id={noteId}
            value={note}
            maxLength={MEDICINE_LIMITS.logNote}
            rows={3}
            disabled={pending}
            aria-describedby={noteHintId}
            className={cn(FIELD, 'resize-y')}
            onChange={(event) => setNote(event.target.value)}
          />
          <p id={noteHintId} className={MUTED}>
            Up to {MEDICINE_LIMITS.logNote.toLocaleString('en-US')} characters, saved as you type it.
            Leave it blank to remove the note.
          </p>
        </div>
      </form>
    </CareDialog>
  )
}
