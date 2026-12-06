import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { compareLocalDays, localDay, parseLocalDate } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import { MEDICINE_LOG_ACTION_ERRORS } from '../../lib/hooks/useMedicines'
import {
  MEDICINE_LIMITS,
  type DueOccurrence,
  type MedicineKind,
  type MedicineLog,
  type MedicineLogPatch,
  type MedicineLogStatus,
} from '../../lib/medicines'
import { CareDialog } from '../care/CareDialog'
import { Icon } from '../ui'

/**
 * Outcome text for the row's polite live region. Lines never name the medicine, so a nearby
 * listener hears the result without the row repeating user-entered content.
 */
export const OCCURRENCE_ROW_MESSAGES = Object.freeze({
  saving: 'Saving personal log…',
  taken: 'Personal log saved as taken.',
  skipped: 'Personal log saved as skipped.',
  edited: 'Personal log updated.',
  undone: 'Personal log removed.',
  future: 'Logging opens on this day.',
})

export type OccurrenceRowState = 'taken' | 'skipped' | 'not_logged' | 'not_logged_yet'

export interface OccurrenceRowProps {
  occurrence: DueOccurrence
  /** Same contract as `useMedicines().mark`: resolves the saved log, or null on failure. */
  onMark(occurrence: DueOccurrence, status: MedicineLogStatus): Promise<MedicineLog | null>
  /** Same contract as `useMedicines().editLog`: resolves the saved log, or null on failure. */
  onEditLog(log: MedicineLog, patch: MedicineLogPatch): Promise<MedicineLog | null>
  /** Same contract as `useMedicines().undo`: resolves true only after the log is deleted. */
  onUndo(log: MedicineLog): Promise<boolean>
  /** Current Local_Day (YYYY-MM-DD). Defaults to the device's Local_Day at render time. */
  today?: string
  /** Locks every control while another medicine write runs elsewhere on the page. */
  disabled?: boolean
  /** Rendered element. Use `div` when the row is not inside a list. */
  as?: 'li' | 'div'
  className?: string
}

type RowAction = 'taken' | 'skipped' | 'undo'

const KIND_LABEL: Record<MedicineKind, string> = {
  medicine: 'Medicine',
  supplement: 'Supplement',
}

const STATE_LABEL: Record<OccurrenceRowState, string> = {
  taken: 'Taken',
  skipped: 'Skipped',
  not_logged: 'Not logged',
  not_logged_yet: 'Not logged yet',
}

const STATE_ICON: Record<OccurrenceRowState, string> = {
  taken: 'check_circle',
  skipped: 'do_not_disturb_on',
  not_logged: 'radio_button_unchecked',
  not_logged_yet: 'schedule',
}

const STATE_CHIP: Record<OccurrenceRowState, string> = {
  taken: 'bg-tertiary-fixed text-on-tertiary-fixed-variant',
  skipped: 'bg-secondary-fixed text-on-secondary-fixed-variant',
  not_logged: 'bg-surface-container-high text-on-surface-variant',
  not_logged_yet: 'bg-surface-container-high text-on-surface-variant',
}

const SUCCESS_FOR: Record<RowAction, string> = {
  taken: OCCURRENCE_ROW_MESSAGES.taken,
  skipped: OCCURRENCE_ROW_MESSAGES.skipped,
  undo: OCCURRENCE_ROW_MESSAGES.undone,
}

const FAILURE_FOR: Record<RowAction, string> = {
  taken: MEDICINE_LOG_ACTION_ERRORS.mark,
  skipped: MEDICINE_LOG_ACTION_ERRORS.mark,
  undo: MEDICINE_LOG_ACTION_ERRORS.undo,
}

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const ACTION_BASE = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-4 font-label-lg text-label-lg',
  'motion-safe:transition-transform motion-safe:active:scale-95',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-60 disabled:cursor-not-allowed disabled:opacity-60',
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

const DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

/** Readable English label for a Local_Day, built from calendar fields so no timezone shifts it. */
export function formatOccurrenceDay(date: string): string {
  const parts = parseLocalDate(date)
  if (parts === null) return date
  const value = new Date(0)
  value.setUTCHours(0, 0, 0, 0)
  value.setUTCFullYear(parts.year, parts.month - 1, parts.day)
  return DAY_FORMAT.format(value)
}

export function occurrenceRowState(occurrence: DueOccurrence): OccurrenceRowState {
  if (occurrence.log !== null) return occurrence.log.status
  return occurrence.elapsed ? 'not_logged' : 'not_logged_yet'
}

const isFutureDay = (date: string, today: string): boolean => {
  try {
    return compareLocalDays(date, today) > 0
  } catch {
    // An unreadable date cannot be proven eligible, so logging stays unavailable.
    return true
  }
}

interface FocusRequest {
  /** Log visible when the action started; a successful action is expected to replace it. */
  log: MedicineLog | null
  settled: boolean
  expectChange: boolean
}

/**
 * One scheduled Due_Occurrence: medicine name, kind, Local_Day, stored routine time, the personal
 * log state as text (Taken, Skipped, Not logged), and the eligible log controls.
 *
 * Unlogged rows offer Mark taken and Mark skipped. Logged rows offer Edit log and Undo. Future
 * Local_Days keep every logging control disabled. Saving, saved, and failed states are announced
 * through a polite live region without moving focus.
 */
export function OccurrenceRow({
  occurrence,
  onMark,
  onEditLog,
  onUndo,
  today,
  disabled = false,
  as: Element = 'li',
  className,
}: OccurrenceRowProps) {
  const uid = useId()
  const nameId = `${uid}-name`
  const errorId = `${uid}-error`
  const futureId = `${uid}-future`
  const rowRef = useRef<HTMLElement | null>(null)
  // Synchronous guard so a second activation cannot start before the first one settles.
  const runningRef = useRef(false)
  const focusRequestRef = useRef<FocusRequest | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<RowAction | null>(null)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)

  const currentDay = today ?? localDay()
  const future = isFutureDay(occurrence.date, currentDay)
  const state = occurrenceRowState(occurrence)
  const dayLabel = formatOccurrenceDay(occurrence.date)
  const isToday = occurrence.date === currentDay
  const context = `${occurrence.medicineName} at ${occurrence.time} on ${dayLabel}`
  const locked = disabled || pending || editing

  // When a save replaces the activated control, keep keyboard focus inside this row instead of
  // dropping it to the document body.
  useEffect(() => {
    const request = focusRequestRef.current
    if (request === null) return
    const row = rowRef.current
    const active = document.activeElement
    const focusLost = !(active instanceof HTMLElement) || active === document.body || !active.isConnected
    if (focusLost && row !== null) {
      const target =
        row.querySelector<HTMLElement>('[data-occurrence-focus="primary"]:not(:disabled)') ??
        row.querySelector<HTMLElement>('[data-occurrence-focus="fallback"]')
      target?.focus()
    }
    if (request.settled && (!request.expectChange || occurrence.log !== request.log)) {
      focusRequestRef.current = null
    }
  }, [focusTick, occurrence.log])

  const requestFocusCheck = () => setFocusTick((value) => value + 1)

  const run = async (action: RowAction): Promise<void> => {
    if (runningRef.current || disabled || future) return
    const log = occurrence.log
    if (action === 'undo' && log === null) return

    runningRef.current = true
    focusRequestRef.current = { log, settled: false, expectChange: true }
    setPending(true)
    setFailed(null)
    setAnnouncement(OCCURRENCE_ROW_MESSAGES.saving)
    requestFocusCheck()

    let succeeded = false
    try {
      if (action === 'undo') {
        succeeded = log !== null && (await onUndo(log)) === true
      } else {
        succeeded = (await onMark(occurrence, action)) !== null
      }
    } catch {
      succeeded = false
    } finally {
      runningRef.current = false
      setPending(false)
    }

    setAnnouncement(succeeded ? SUCCESS_FOR[action] : FAILURE_FOR[action])
    setFailed(succeeded ? null : action)
    focusRequestRef.current = { log, settled: true, expectChange: succeeded }
    requestFocusCheck()
  }

  const dismissError = () => {
    if (pending) return
    focusRequestRef.current = { log: occurrence.log, settled: true, expectChange: false }
    setFailed(null)
    setAnnouncement(null)
    requestFocusCheck()
  }

  const retry = () => {
    if (failed === null || locked) return
    if (failed === 'undo' && occurrence.log === null) {
      dismissError()
      return
    }
    void run(failed)
  }

  const openEditor = () => {
    if (locked || future || occurrence.log === null) return
    setFailed(null)
    setAnnouncement(null)
    setEditing(true)
  }

  const controlProps = (focus: 'primary' | null) => ({
    type: 'button' as const,
    disabled: future,
    'aria-disabled': (!future && locked) || undefined,
    'aria-describedby': future ? futureId : undefined,
    'data-occurrence-focus': focus ?? undefined,
  })

  // The separating space stays outside the hidden span; accessible-name computation trims it inside.
  const assistiveContext = (action: RowAction | 'edit') => (
    <>
      {' '}
      <span className="sr-only">
        {action === 'undo' || action === 'edit' ? `personal log for ${context}` : `for ${context}`}
      </span>
    </>
  )

  return (
    <Element
      ref={(node: HTMLElement | null) => {
        rowRef.current = node
      }}
      data-occurrence-key={occurrence.key}
      data-state={state}
      aria-labelledby={nameId}
      aria-busy={pending || undefined}
      className={cn('flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-low p-3', className)}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 grow basis-40">
          <p
            id={nameId}
            tabIndex={-1}
            data-occurrence-focus="fallback"
            className="break-words rounded-lg font-title-md text-title-md text-on-surface focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {occurrence.medicineName}
          </p>
          <p className={MUTED}>
            {KIND_LABEL[occurrence.kind]} <span aria-hidden="true">·</span>{' '}
            <time dateTime={occurrence.date}>
              {isToday ? `Today, ${dayLabel}` : dayLabel}
            </time>{' '}
            <span aria-hidden="true">·</span> Routine time{' '}
            <time dateTime={occurrence.time}>{occurrence.time}</time>
          </p>
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-label-md text-label-md',
            STATE_CHIP[state],
          )}
        >
          <Icon name={STATE_ICON[state]} className="text-[16px]" />
          <span className="sr-only">Personal log status:</span>{' '}
          <span data-testid="occurrence-state">{STATE_LABEL[state]}</span>
        </span>
      </div>

      <div className="flex min-w-0 flex-wrap gap-2">
        {/* Distinct keys stop React from reusing a focused button node for a different action. */}
        {occurrence.log === null ? (
          <>
            <button
              key="taken"
              {...controlProps('primary')}
              className={PRIMARY_ACTION}
              onClick={() => void run('taken')}
            >
              Mark taken{assistiveContext('taken')}
            </button>
            <button
              key="skipped"
              {...controlProps(null)}
              className={SECONDARY_ACTION}
              onClick={() => void run('skipped')}
            >
              Mark skipped{assistiveContext('skipped')}
            </button>
          </>
        ) : (
          <>
            <button
              key="edit"
              {...controlProps('primary')}
              className={SECONDARY_ACTION}
              onClick={openEditor}
            >
              Edit log{assistiveContext('edit')}
            </button>
            <button
              key="undo"
              {...controlProps(null)}
              className={SECONDARY_ACTION}
              onClick={() => void run('undo')}
            >
              Undo{assistiveContext('undo')}
            </button>
          </>
        )}
      </div>

      {future && (
        <p id={futureId} className={MUTED}>
          {OCCURRENCE_ROW_MESSAGES.future}
        </p>
      )}

      {failed !== null && (
        <div className="flex min-w-0 flex-col gap-2 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
          <p id={errorId} className="break-words font-body-sm text-body-sm">
            {FAILURE_FOR[failed]}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-describedby={errorId}
              aria-disabled={locked || undefined}
              className={ERROR_ACTION}
              onClick={retry}
            >
              Try again
            </button>
            <button
              type="button"
              aria-describedby={errorId}
              aria-disabled={locked || undefined}
              className={ERROR_ACTION}
              onClick={dismissError}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement ?? ''}
      </p>

      {editing && occurrence.log !== null && (
        <LogEditor
          occurrence={occurrence}
          log={occurrence.log}
          dayLabel={dayLabel}
          onEditLog={onEditLog}
          onClose={(saved) => {
            setEditing(false)
            if (saved) setAnnouncement(OCCURRENCE_ROW_MESSAGES.edited)
          }}
        />
      )}
    </Element>
  )
}

/** Edits the status and note of one existing log. The occurrence identity never changes. */
function LogEditor({
  occurrence,
  log,
  dayLabel,
  onEditLog,
  onClose,
}: {
  occurrence: DueOccurrence
  log: MedicineLog
  dayLabel: string
  onEditLog: OccurrenceRowProps['onEditLog']
  onClose(saved: boolean): void
}) {
  const uid = useId()
  const noteId = `${uid}-note`
  const noteHintId = `${uid}-note-hint`
  const [status, setStatus] = useState<MedicineLogStatus>(log.status)
  const [note, setNote] = useState(log.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savingRef = useRef(false)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingRef.current) return
    const nextNote = note.trim() === '' ? undefined : note
    if (status === log.status && nextNote === log.note) {
      onClose(false)
      return
    }

    savingRef.current = true
    setSaving(true)
    setError(null)
    let saved = false
    try {
      saved = (await onEditLog(log, { status, note: nextNote })) !== null
    } catch {
      saved = false
    } finally {
      savingRef.current = false
      setSaving(false)
    }
    if (saved) onClose(true)
    else setError(MEDICINE_LOG_ACTION_ERRORS.editLog)
  }

  const formId = `${uid}-form`
  return (
    <CareDialog
      title="Edit personal log"
      description={`${occurrence.medicineName} · ${dayLabel} · Routine time ${occurrence.time}`}
      onClose={() => onClose(false)}
      pending={saving}
      error={error}
      status={saving ? OCCURRENCE_ROW_MESSAGES.saving : null}
      actions={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={() => onClose(false)}
            className={SECONDARY_ACTION}
          >
            Cancel
          </button>
          <button type="submit" form={formId} aria-disabled={saving || undefined} className={PRIMARY_ACTION}>
            {saving ? 'Saving…' : 'Save log'}
          </button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex min-w-0 flex-col gap-4">
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 font-label-lg text-label-lg text-on-surface">Status</legend>
          {(['taken', 'skipped'] as const).map((value) => (
            <label
              key={value}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-hairline px-4',
                'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
              )}
            >
              <input
                type="radio"
                name={`${uid}-status`}
                value={value}
                checked={status === value}
                disabled={saving}
                data-care-dialog-initial-focus={status === value ? '' : undefined}
                onChange={() => setStatus(value)}
                className="h-5 w-5 accent-primary"
              />
              <span className="font-body-md text-body-md text-on-surface">{STATE_LABEL[value]}</span>
            </label>
          ))}
        </fieldset>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={noteId} className="font-label-lg text-label-lg text-on-surface">
            Note (optional)
          </label>
          <textarea
            id={noteId}
            value={note}
            maxLength={MEDICINE_LIMITS.logNote}
            disabled={saving}
            aria-describedby={noteHintId}
            rows={3}
            onChange={(event) => setNote(event.target.value)}
            className={cn(
              'min-h-11 w-full min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface',
              FOCUS_RING,
            )}
          />
          <p id={noteHintId} className={MUTED}>
            Up to {MEDICINE_LIMITS.logNote} characters. {note.length} of {MEDICINE_LIMITS.logNote} used.
          </p>
        </div>
      </form>
    </CareDialog>
  )
}
