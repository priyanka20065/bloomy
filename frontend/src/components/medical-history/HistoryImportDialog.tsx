import { useState } from 'react'
import {
  planHistoryImport,
  type HistoryImportInvalid,
  type HistoryImportProfile,
  type MedicalHistoryRecord,
} from '../../lib/medicalHistory'
import type { HistoryImportExecutionReport } from '../../lib/hooks/useMedicalHistory'
import { CareDialog } from '../care/CareDialog'
import { PillButton, ProgressBar } from '../ui'

const IMPORT_ERROR =
  'The History import could not finish. Completed entries are safe, and the remaining entries can be retried.'

interface CandidateRow {
  key: string
  kind: 'condition' | 'allergy'
  title: string
  normalizedTitle: string
  sourceIndex: number
  profileField: 'conditions' | 'allergies'
  outcome: 'ready' | 'matched' | 'duplicate'
  readyIndex: number | null
}

export interface HistoryImportDialogProps {
  profile: HistoryImportProfile
  existing: readonly MedicalHistoryRecord[]
  report?: HistoryImportExecutionReport | null
  pending?: boolean
  error?: string | null
  onImport: () => Promise<HistoryImportExecutionReport>
  onRetry?: () => Promise<boolean>
  onClose: () => void
}

const plural = (count: number, singular: string, pluralForm = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralForm}`

const sourceOrder = (field: 'conditions' | 'allergies') =>
  field === 'conditions' ? 0 : 1

const candidateOrder = (left: CandidateRow, right: CandidateRow) =>
  sourceOrder(left.profileField) - sourceOrder(right.profileField) ||
  left.sourceIndex - right.sourceIndex

const invalidOrder = (left: HistoryImportInvalid, right: HistoryImportInvalid) =>
  sourceOrder(left.profileField) - sourceOrder(right.profileField) ||
  left.sourceIndex - right.sourceIndex

const kindLabel = (kind: 'condition' | 'allergy') =>
  kind === 'condition' ? 'Condition' : 'Allergy'

const invalidReason = (entry: HistoryImportInvalid): string => {
  if (entry.reason === 'blank') return 'This profile entry is blank.'
  if (entry.reason === 'too_long') return 'This profile entry is longer than 160 characters.'
  return 'This profile entry is not text.'
}

const invalidValue = (entry: HistoryImportInvalid): string => {
  if (typeof entry.value !== 'string') return 'Non-text profile entry'
  return entry.value.trim() || 'Blank profile entry'
}

const countReportFromPlan = (
  matched: number,
  skipped: number,
  invalid: number,
): HistoryImportExecutionReport => ({
  created: 0,
  matched,
  skipped,
  invalid,
  incomplete: 0,
})

function ImportCounts({
  report,
  heading,
}: {
  report: HistoryImportExecutionReport
  heading: string
}) {
  const counts = [
    { label: 'Created', value: report.created },
    { label: 'Matched', value: report.matched },
    { label: 'Skipped', value: report.skipped },
    { label: 'Invalid', value: report.invalid },
  ] as const

  return (
    <section aria-labelledby="history-import-results-heading">
      <h3
        id="history-import-results-heading"
        className="font-title-md text-title-md text-on-surface"
      >
        {heading}
      </h3>
      <dl
        aria-label="History import counts"
        className="mt-3 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {counts.map(({ label, value }) => (
          <div
            key={label}
            className="min-w-0 rounded-2xl bg-surface-container-low px-3 py-3 text-center"
          >
            <dt className="font-label-md text-label-md text-on-surface-variant">{label}</dt>
            <dd className="mt-1 font-headline-md text-headline-md text-on-surface">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/**
 * Reviews and runs the non-destructive profile condition/allergy import.
 *
 * The plan is intentionally captured when the dialog opens. Records reconciled while an import is
 * running therefore cannot make candidates disappear from the progress view. Closing and reopening
 * creates a fresh plan, which visibly turns previously imported candidates into existing matches.
 */
export function HistoryImportDialog({
  profile,
  existing,
  report,
  pending = false,
  error,
  onImport,
  onRetry,
  onClose,
}: HistoryImportDialogProps) {
  const [plan] = useState(() => planHistoryImport(profile, existing))
  const [started, setStarted] = useState(report !== null && report !== undefined)
  const [localPending, setLocalPending] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [localReport, setLocalReport] = useState<HistoryImportExecutionReport | null>(
    report ?? null,
  )

  const candidateRows: CandidateRow[] = [
    ...plan.created.map((entry, readyIndex): CandidateRow => ({
      key: `${entry.profileField}-${entry.sourceIndex}-ready`,
      kind: entry.kind,
      title: entry.title,
      normalizedTitle: entry.normalizedTitle,
      sourceIndex: entry.sourceIndex,
      profileField: entry.profileField,
      outcome: 'ready',
      readyIndex,
    })),
    ...plan.matched.map((entry): CandidateRow => ({
      key: `${entry.profileField}-${entry.sourceIndex}-matched`,
      kind: entry.kind,
      title: entry.title,
      normalizedTitle: entry.normalizedTitle,
      sourceIndex: entry.sourceIndex,
      profileField: entry.profileField,
      outcome: 'matched',
      readyIndex: null,
    })),
    ...plan.skipped.map((entry): CandidateRow => ({
      key: `${entry.profileField}-${entry.sourceIndex}-duplicate`,
      kind: entry.kind,
      title: entry.title,
      normalizedTitle: entry.normalizedTitle,
      sourceIndex: entry.sourceIndex,
      profileField: entry.profileField,
      outcome: 'duplicate',
      readyIndex: null,
    })),
  ].sort(candidateOrder)
  const invalidEntries = [...plan.invalid].sort(invalidOrder)

  const isPending = pending || localPending
  const activeError = error ?? localError
  const activeReport = report ?? localReport
  const totalCandidates = plan.created.length
  const completedCandidates = activeReport
    ? Math.max(0, Math.min(totalCandidates, totalCandidates - activeReport.incomplete))
    : 0
  const isComplete = started && activeReport !== null && activeReport.incomplete === 0
  const noNewCandidates = totalCandidates === 0
  const shownReport = activeReport ?? (noNewCandidates
    ? countReportFromPlan(plan.matched.length, plan.skipped.length, plan.invalid.length)
    : null)
  const canRetry = !isPending && onRetry !== undefined && (
    Boolean(activeError) || Boolean(activeReport && activeReport.incomplete > 0)
  )
  const canStart = !isPending && !started && totalCandidates > 0

  const status = isPending
    ? `History import in progress. ${completedCandidates} of ${totalCandidates} candidates processed.`
    : activeError && activeReport
      ? `History import paused. ${completedCandidates} of ${totalCandidates} candidates processed; ${activeReport.incomplete === 1 ? '1 entry remains' : `${activeReport.incomplete} entries remain`}.`
      : isComplete && activeReport
        ? `History import complete. Created ${activeReport.created}, matched ${activeReport.matched}, skipped ${activeReport.skipped}, invalid ${activeReport.invalid}.`
        : noNewCandidates
          ? 'No new entries to import. Existing normalized matches will not be duplicated.'
          : undefined

  const runImport = async () => {
    if (!canStart) return
    setStarted(true)
    setLocalError(null)
    setLocalPending(true)
    try {
      setLocalReport(await onImport())
    } catch {
      setLocalError(IMPORT_ERROR)
    } finally {
      setLocalPending(false)
    }
  }

  const runRetry = async () => {
    if (!canRetry || !onRetry) return
    setStarted(true)
    setLocalError(null)
    setLocalPending(true)
    try {
      await onRetry()
    } catch {
      setLocalError(IMPORT_ERROR)
    } finally {
      setLocalPending(false)
    }
  }

  const actions = (
    <>
      <PillButton
        variant="ghost"
        disabled={isPending}
        onClick={onClose}
        data-care-dialog-initial-focus={!canStart && !canRetry ? '' : undefined}
      >
        {isComplete || noNewCandidates ? 'Done' : 'Close'}
      </PillButton>
      {canRetry && (
        <PillButton
          onClick={() => void runRetry()}
          data-care-dialog-initial-focus
        >
          Retry remaining entries
        </PillButton>
      )}
      {canStart && (
        <PillButton
          onClick={() => void runImport()}
          data-care-dialog-initial-focus
        >
          Import {plural(totalCandidates, 'entry', 'entries')}
        </PillButton>
      )}
    </>
  )

  return (
    <CareDialog
      title="Import profile history"
      description="Review profile conditions and allergies before creating Medical History entries."
      onClose={onClose}
      pending={isPending}
      error={activeError}
      status={status}
      actions={actions}
      contentClassName="flex min-w-0 flex-col gap-5"
    >
      <section className="min-w-0 rounded-2xl bg-tertiary-fixed px-4 py-3 text-on-tertiary-fixed">
        <h3 className="font-title-md text-title-md">Your profile stays unchanged</h3>
        <p className="mt-1 font-body-md text-body-md">
          Import creates separate Medical History entries. It does not edit or remove your profile
          conditions or allergies.
        </p>
        <p className="mt-2 font-body-sm text-body-sm text-on-tertiary-fixed-variant">
          Created entries are labeled <strong>Profile-imported information</strong>. This source
          label does not mean a clinician confirmed the information.
        </p>
      </section>

      <section aria-labelledby="history-import-candidates-heading" className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
          <h3
            id="history-import-candidates-heading"
            className="font-title-md text-title-md text-on-surface"
          >
            Profile candidates
          </h3>
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            {plural(totalCandidates, 'ready entry', 'ready entries')}
          </p>
        </div>

        {candidateRows.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-surface-container-low px-4 py-3 font-body-md text-body-md text-on-surface-variant">
            No valid condition or allergy candidates were found.
          </p>
        ) : (
          <ul
            aria-labelledby="history-import-candidates-heading"
            className="mt-3 flex min-w-0 flex-col gap-3"
          >
            {candidateRows.map((candidate) => {
              const processed = candidate.readyIndex !== null &&
                candidate.readyIndex < completedCandidates
              const state = candidate.outcome === 'matched'
                ? 'Already matched — no duplicate will be created'
                : candidate.outcome === 'duplicate'
                  ? 'Duplicate profile entry — skipped'
                  : processed
                    ? 'Processed without creating a duplicate'
                    : 'Ready to import'

              return (
                <li
                  key={candidate.key}
                  className="min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest p-4"
                >
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-label-md text-label-md text-secondary">
                        {kindLabel(candidate.kind)} candidate
                      </p>
                      <p className="mt-1 break-words font-title-md text-title-md text-on-surface">
                        {candidate.title}
                      </p>
                    </div>
                    <span className="rounded-full bg-secondary-fixed px-3 py-1 font-label-sm text-label-sm text-on-secondary-fixed-variant">
                      {state}
                    </span>
                  </div>
                  <dl className="mt-3 grid min-w-0 gap-2 font-body-sm text-body-sm sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="font-label-md text-label-md text-on-surface-variant">
                        Normalized match name
                      </dt>
                      <dd className="mt-0.5 break-words text-on-surface">
                        {candidate.normalizedTitle}
                      </dd>
                    </div>
                    {candidate.outcome === 'ready' && (
                      <div className="min-w-0">
                        <dt className="font-label-md text-label-md text-on-surface-variant">
                          Source label after import
                        </dt>
                        <dd className="mt-0.5 text-on-surface">
                          Profile-imported information
                        </dd>
                      </div>
                    )}
                  </dl>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {invalidEntries.length > 0 && (
        <section aria-labelledby="history-import-invalid-heading" className="min-w-0">
          <h3
            id="history-import-invalid-heading"
            className="font-title-md text-title-md text-on-surface"
          >
            Invalid profile entries
          </h3>
          <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
            These entries cannot be imported. They remain unchanged in your profile.
          </p>
          <ul
            aria-labelledby="history-import-invalid-heading"
            className="mt-3 flex min-w-0 flex-col gap-2"
          >
            {invalidEntries.map((entry) => (
              <li
                key={`${entry.profileField}-${entry.sourceIndex}-invalid`}
                className="min-w-0 rounded-2xl bg-error-container px-4 py-3 text-on-error-container"
              >
                <p className="font-label-md text-label-md">
                  {kindLabel(entry.kind)} profile entry {entry.sourceIndex + 1}
                </p>
                <p className="mt-1 break-words font-body-md text-body-md">
                  {invalidValue(entry)}
                </p>
                <p className="mt-1 font-body-sm text-body-sm">{invalidReason(entry)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(started || noNewCandidates) && totalCandidates > 0 && (
        <section aria-labelledby="history-import-progress-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3
              id="history-import-progress-heading"
              className="font-title-md text-title-md text-on-surface"
            >
              Import progress
            </h3>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              {completedCandidates} of {totalCandidates} processed
            </p>
          </div>
          <ProgressBar
            value={totalCandidates === 0 ? 1 : completedCandidates / totalCandidates}
            label="History import progress"
            className="mt-3"
          />
        </section>
      )}

      {shownReport && (
        <ImportCounts
          report={shownReport}
          heading={isComplete ? 'Import complete' : noNewCandidates ? 'Import check' : 'Current counts'}
        />
      )}
    </CareDialog>
  )
}
