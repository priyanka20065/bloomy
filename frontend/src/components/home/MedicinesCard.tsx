import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMinuteClock } from '../../lib/bunny/ambient'
import { useBunnyBus } from '../../lib/bunny/reactionBus'
import { cn } from '../../lib/cn'
import {
  useHomeMedicines,
  type HomeMedicineActions,
  type HomeMedicinesSetupLink,
} from '../../lib/hooks/useHomeMedicines'
import {
  CARE_REACTION_LINES,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
  type DueOccurrence,
  type MedicineKind,
} from '../../lib/medicines'
import { ACCENT_CLASSES, Card, Icon, Skeleton } from '../ui'

/** Exact Home card title (Requirement 6.22). */
export const MEDICINES_CARD_TITLE = 'Medicines & supplements'

/** Outcome text for the card's polite live region. It never names a medicine. */
export const MEDICINES_CARD_ANNOUNCEMENTS = Object.freeze({
  taken: 'Personal log saved as taken.',
  skipped: 'Personal log saved as skipped.',
  undone: 'Personal log removed.',
})

const MEDICINES_ROUTE = '/health/medicines'

type RowAction = 'taken' | 'skipped' | 'undo'
type OccurrenceState = 'taken' | 'skipped' | 'not_logged' | 'not_logged_yet'
type FocusTarget = { kind: 'row'; key: string } | { kind: 'title' }

interface RowActionRef {
  key: string
  action: RowAction
}

interface RowButton {
  action: RowAction
  label: string
  primary: boolean
  /** Receives focus when the control that was activated is replaced after a save. */
  focusTarget: boolean
}

const ANNOUNCEMENT_FOR: Record<RowAction, string> = {
  taken: MEDICINES_CARD_ANNOUNCEMENTS.taken,
  skipped: MEDICINES_CARD_ANNOUNCEMENTS.skipped,
  undo: MEDICINES_CARD_ANNOUNCEMENTS.undone,
}

const KIND_LABEL: Record<MedicineKind, string> = {
  medicine: 'Medicine',
  supplement: 'Supplement',
}

const STATE_LABEL: Record<OccurrenceState, string> = {
  taken: 'Taken',
  skipped: 'Skipped',
  not_logged: 'Not logged',
  not_logged_yet: 'Not logged yet',
}

const STATE_ICON: Record<OccurrenceState, string> = {
  taken: 'check_circle',
  skipped: 'do_not_disturb_on',
  not_logged: 'radio_button_unchecked',
  not_logged_yet: 'schedule',
}

const STATE_CHIP: Record<OccurrenceState, string> = {
  taken: 'bg-tertiary-fixed text-on-tertiary-fixed-variant',
  skipped: 'bg-secondary-fixed text-on-secondary-fixed-variant',
  not_logged: 'bg-surface-container-high text-on-surface-variant',
  not_logged_yet: 'bg-surface-container-high text-on-surface-variant',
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
const PILL_LINK = cn(
  'inline-flex min-h-11 items-center justify-center self-start rounded-full bg-blush px-5 text-center font-label-lg text-label-lg text-on-surface',
  'transition-colors hover:bg-primary-fixed motion-reduce:transition-none',
  FOCUS_RING,
)
const TEXT_LINK = cn(
  'inline-flex min-h-11 items-center self-start rounded-full font-label-md text-label-md font-semibold text-primary underline-offset-2 hover:underline',
  FOCUS_RING,
)
const MUTED = 'font-body-sm text-body-sm text-on-surface-variant'
const STATE_TITLE = 'break-words font-title-md text-title-md font-bold text-on-surface'

const occurrenceState = (occurrence: DueOccurrence): OccurrenceState => {
  if (occurrence.log !== null) return occurrence.log.status
  return occurrence.elapsed ? 'not_logged' : 'not_logged_yet'
}

/** Unlogged rows offer both marks; logged rows offer the other mark and Undo. */
const rowButtons = (occurrence: DueOccurrence): RowButton[] => {
  if (occurrence.log === null) {
    return [
      { action: 'taken', label: 'Mark taken', primary: true, focusTarget: true },
      { action: 'skipped', label: 'Mark skipped', primary: false, focusTarget: false },
    ]
  }
  const alternate: RowAction = occurrence.log.status === 'taken' ? 'skipped' : 'taken'
  return [
    {
      action: alternate,
      label: alternate === 'taken' ? 'Mark taken' : 'Mark skipped',
      primary: false,
      focusTarget: false,
    },
    { action: 'undo', label: 'Undo', primary: false, focusTarget: true },
  ]
}

function OccurrenceRow({
  occurrence,
  busy,
  locked,
  onAction,
}: {
  occurrence: DueOccurrence
  busy: boolean
  locked: boolean
  onAction(action: RowAction): void
}) {
  const state = occurrenceState(occurrence)
  const context = `${occurrence.medicineName} at ${occurrence.time}`
  return (
    <li
      data-occurrence-key={occurrence.key}
      aria-busy={busy || undefined}
      className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-container-low p-3"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 grow basis-40">
          <p className="break-words font-title-md text-title-md text-on-surface">{occurrence.medicineName}</p>
          <p className={MUTED}>
            {KIND_LABEL[occurrence.kind]} <span aria-hidden="true">·</span> Routine time {occurrence.time}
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
          {STATE_LABEL[state]}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        {rowButtons(occurrence).map((button) => (
          <button
            key={button.action}
            type="button"
            aria-disabled={locked || undefined}
            data-medicine-focus={button.focusTarget ? 'primary' : undefined}
            className={button.primary ? PRIMARY_ACTION : SECONDARY_ACTION}
            onClick={() => {
              if (!locked) onAction(button.action)
            }}
          >
            {button.label}{' '}
            <span className="sr-only">
              {button.action === 'undo' ? `personal log for ${context}` : `for ${context}`}
            </span>
          </button>
        ))}
      </div>
    </li>
  )
}

function LoadingState() {
  return (
    <div role="status" aria-label="Loading medicines and supplements" className="flex flex-col gap-2">
      <Skeleton className="h-6 w-3/4 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-1/2 motion-reduce:animate-none" />
      <span className="sr-only">Loading medicines and supplements…</span>
    </div>
  )
}

function LoadError({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="break-words font-body-md text-body-md text-on-surface-variant">{message}</p>
      <button type="button" className={cn(SECONDARY_ACTION, 'self-start')} onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

/** Read-only fallback before structured mode. It offers setup and never writes a record. */
function LegacyFallback({
  names,
  setupLink,
}: {
  names: readonly string[]
  setupLink: Readonly<HomeMedicinesSetupLink>
}) {
  const link = (
    <Link to={setupLink.to} className={PILL_LINK}>
      {setupLink.label}
    </Link>
  )
  if (names.length === 0) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0">
          <p className={STATE_TITLE}>No medicines or supplements yet</p>
          <p className={cn('mt-1', MUTED)}>
            Add a medicine or supplement to keep its routine times and personal logs here.
          </p>
        </div>
        {link}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="min-w-0">
        <p className={STATE_TITLE}>Saved in your profile</p>
        <p className={cn('mt-1', MUTED)}>
          These names are shown for reference only. They have no routine times or personal logs yet.
        </p>
      </div>
      <ul aria-label="Names saved in your profile" className="flex min-w-0 flex-col gap-1.5">
        {names.map((name) => (
          <li key={name} className="flex min-w-0 items-start gap-2 rounded-2xl bg-surface-container-low px-3 py-2">
            <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span className="min-w-0 break-words font-body-md text-body-md text-on-surface">{name}</span>
          </li>
        ))}
      </ul>
      <p className={MUTED}>{MEDICINE_SAVE_REMINDER}</p>
      {link}
    </div>
  )
}

function StructuredEmpty() {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="min-w-0">
        <p className={STATE_TITLE}>No medicines or supplements saved</p>
        <p className={cn('mt-1', MUTED)}>
          Add one on the Medicines page to see its routine times and personal logs here.
        </p>
      </div>
      <Link to={MEDICINES_ROUTE} className={PILL_LINK}>
        Open medicines
      </Link>
    </div>
  )
}

function NoRoutineToday() {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className={STATE_TITLE}>No routine times today</p>
      <p className={MUTED}>
        None of your saved medicines or supplements has a routine time stored for today.
      </p>
      <Link to={MEDICINES_ROUTE} className={TEXT_LINK}>
        Open medicines
      </Link>
    </div>
  )
}

/**
 * Home "Medicines & supplements" card.
 *
 * Before structured mode it lists distinct profile names as read-only reference and links to setup
 * or import. In structured mode it shows today's routine times from `medicine` and `medicine_log`
 * records with taken, skipped, and undo actions, or an empty structured state. Profile names never
 * return as routines once structured mode is active.
 */
export function MedicinesCard() {
  // Re-render at least once a minute and when the tab becomes visible, so the hook's Today
  // projection follows the Local_Day and elapsed routine times without a page reload.
  useMinuteClock()
  const view = useHomeMedicines()
  const bus = useBunnyBus()
  const uid = useId()
  const titleId = `${uid}-title`
  const actionErrorId = `${uid}-action-error`
  const titleRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  // Synchronous guard so a second click cannot start an action before the first one settles.
  const runningRef = useRef(false)
  const focusTargetRef = useRef<FocusTarget | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const [pending, setPending] = useState<RowActionRef | null>(null)
  const [failed, setFailed] = useState<RowActionRef | null>(null)
  const [announcement, setAnnouncement] = useState<string | null>(null)

  // A saved mark replaces the activated button. Keep keyboard focus in the same row, or on the
  // card title when the row is gone, instead of dropping it to the document body.
  useEffect(() => {
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (target === null) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && active.isConnected) return
    const row = target.kind === 'row'
      ? Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-occurrence-key]') ?? [])
          .find((element) => element.dataset.occurrenceKey === target.key)
      : undefined
    const preferred = row?.querySelector<HTMLElement>('[data-medicine-focus="primary"]')
    ;(preferred ?? titleRef.current)?.focus()
  }, [focusRequest])

  const requestFocus = (target: FocusTarget) => {
    focusTargetRef.current = target
    setFocusRequest((value) => value + 1)
  }

  const runAction = async (
    actions: HomeMedicineActions,
    occurrence: DueOccurrence,
    action: RowAction,
  ): Promise<void> => {
    if (runningRef.current) return
    runningRef.current = true
    const attempt: RowActionRef = { key: occurrence.key, action }
    setPending(attempt)
    setFailed(null)
    setAnnouncement(null)

    let succeeded = false
    try {
      if (action === 'undo') {
        succeeded = occurrence.log !== null && await actions.undo(occurrence.log)
      } else {
        const saved = action === 'taken'
          ? await actions.markTaken(occurrence)
          : await actions.markSkipped(occurrence)
        succeeded = saved !== null
        // Requirement 17.1: only a successful taken save earns the identifier-free Happy line.
        if (saved !== null && action === 'taken') {
          bus.react('happy', { line: CARE_REACTION_LINES.taken })
        }
      }
    } catch {
      succeeded = false
    } finally {
      runningRef.current = false
      setPending(null)
    }

    if (succeeded) setAnnouncement(ANNOUNCEMENT_FOR[action])
    else setFailed(attempt)
    requestFocus({ kind: 'row', key: occurrence.key })
  }

  const dismissActionError = () => {
    const key = failed?.key ?? null
    view.clearActionError()
    setFailed(null)
    requestFocus(key === null ? { kind: 'title' } : { kind: 'row', key })
  }

  const retryFailedAction = () => {
    if (failed === null || view.mode !== 'structured' || runningRef.current) return
    const occurrence = view.today.find((candidate) => candidate.key === failed.key)
    if (occurrence === undefined || (failed.action === 'undo' && occurrence.log === null)) {
      dismissActionError()
      return
    }
    void runAction(view.actions, occurrence, failed.action)
  }

  const retryLoad = async () => {
    setAnnouncement(null)
    await view.reload()
    requestFocus({ kind: 'title' })
  }

  const locked = pending !== null
  let badge: ReactNode = null
  let body: ReactNode

  if (view.loading) {
    body = <LoadingState />
  } else if (view.error !== null) {
    body = <LoadError message={view.error} onRetry={() => void retryLoad()} />
  } else if (view.mode === 'legacy') {
    body = <LegacyFallback names={view.legacyNames} setupLink={view.setupLink} />
  } else if (view.structuredEmpty) {
    body = <StructuredEmpty />
  } else if (view.today.length === 0) {
    body = <NoRoutineToday />
  } else {
    const actions = view.actions
    const logged = view.today.filter((occurrence) => occurrence.log !== null).length
    badge = (
      <span className="shrink-0 rounded-full bg-surface-container-low px-2.5 py-1 font-label-md text-label-md text-primary">
        {logged} of {view.today.length} logged
      </span>
    )
    body = (
      <div className="flex min-w-0 flex-col gap-3">
        {view.actionError !== null && (
          <div className="flex min-w-0 flex-col gap-2 rounded-2xl bg-error-container px-4 py-3 text-on-error-container">
            <p id={actionErrorId} className="break-words font-body-sm text-body-sm">
              {view.actionError}
            </p>
            <div className="flex flex-wrap gap-2">
              {failed !== null && (
                <button
                  type="button"
                  aria-describedby={actionErrorId}
                  aria-disabled={locked || undefined}
                  className={ERROR_ACTION}
                  onClick={retryFailedAction}
                >
                  Try again
                </button>
              )}
              <button
                type="button"
                aria-describedby={actionErrorId}
                aria-disabled={locked || undefined}
                className={ERROR_ACTION}
                onClick={() => {
                  if (!locked) dismissActionError()
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        <ul ref={listRef} aria-label="Today's routine times" className="flex min-w-0 flex-col gap-2.5">
          {view.today.map((occurrence) => (
            <OccurrenceRow
              key={occurrence.key}
              occurrence={occurrence}
              busy={pending?.key === occurrence.key}
              locked={locked}
              onAction={(action) => void runAction(actions, occurrence, action)}
            />
          ))}
        </ul>
        <div className="flex min-w-0 flex-col gap-1">
          <p className={MUTED}>{view.personalLogNotice}</p>
          <p className={MUTED}>{MEDICINE_SAVE_REMINDER}</p>
          <p className={MUTED}>{SCHEDULE_STORAGE_NOTICE}</p>
        </div>
        <Link to={MEDICINES_ROUTE} className={TEXT_LINK}>
          Open medicines
        </Link>
      </div>
    )
  }

  // A failed list request clears any earlier outcome, so no stale success stays announced (16.12).
  const liveMessage = view.error !== null ? '' : view.actionError ?? announcement ?? ''

  return (
    <Card aria-labelledby={titleId} className="flex min-w-0 flex-col">
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full',
              ACCENT_CLASSES.rose,
            )}
          >
            <Icon name="medication" className="text-[18px]" />
          </span>
          <div className="min-w-0">
            <span className="block font-label-sm text-label-sm uppercase tracking-widest text-secondary">
              Wellness care
            </span>
            <h2
              ref={titleRef}
              id={titleId}
              tabIndex={-1}
              className="break-words rounded-lg font-headline-sm text-headline-sm text-on-surface focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {MEDICINES_CARD_TITLE}
            </h2>
          </div>
        </div>
        {badge}
      </div>
      {body}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>
    </Card>
  )
}
