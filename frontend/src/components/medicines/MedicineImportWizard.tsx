import { useEffect, useId, useRef, useState } from 'react'
import {
  configureMedicineImport,
  MEDICINE_LIMITS,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
  type HHMM,
  type Medicine,
  type MedicineImportCandidate,
  type MedicineImportConfiguration,
  type MedicineImportInvalid,
  type MedicineImportMatch,
  type MedicineImportPlan,
  type MedicineImportSelection,
  type MedicineKind,
  type ScheduleMode,
} from '../../lib/medicines'
import {
  MEDICINE_IMPORT_ERRORS,
  type MedicineAction,
  type MedicineImportExecutionReport,
} from '../../lib/hooks/useMedicines'
import { CareDialog } from '../care/CareDialog'
import { PillButton, ProgressBar } from '../ui'

const IMPORT_ERROR =
  'The medicine import could not finish. Completed entries are kept, and your choices are still here. Try again.'
const VALIDATION_ERROR = 'Some import choices need attention. Review the highlighted fields.'
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** Per-candidate choices. Empty strings mean the user has not chosen yet; nothing is defaulted. */
interface CandidateForm {
  include: boolean
  kind: MedicineKind | ''
  scheduleMode: ScheduleMode | ''
  times: string[]
  convertLegacyLogs: boolean
}

interface CandidateErrors {
  kind?: string
  scheduleMode?: string
  times?: string
  general?: string
}

interface SubmittedImport {
  /** Candidates selected for creation; unselected candidates count as skipped. */
  selectedCount: number
  convertLegacyLogs: boolean
}

export interface MedicineImportWizardProps {
  /** The hook's `importPlan`. It is captured once when the wizard opens. */
  plan: MedicineImportPlan
  /** Saved medicines, used only to offer legacy-log conversion for names that are already saved. */
  existing?: readonly Medicine[]
  /** The hook's `importReport`. */
  report: MedicineImportExecutionReport | null
  /** The hook's `action`, `actionError`, and `actionLoading`. Only `import` state is shown. */
  action: MedicineAction | null
  actionError: string | null
  actionLoading: boolean
  /** Overrides retry detection, for example with `retryState?.action === 'import'`. */
  retryAvailable?: boolean
  onImport: (
    selections: readonly MedicineImportSelection[],
  ) => Promise<MedicineImportExecutionReport | null>
  onRetry: () => Promise<boolean>
  onClose: () => void
}

const plural = (count: number, singular: string, pluralForm = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralForm}`

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.max(minimum, Math.min(maximum, value))

const emptyForm = (): CandidateForm => ({
  include: true,
  kind: '',
  scheduleMode: '',
  times: [''],
  convertLegacyLogs: false,
})

const invalidReason = (entry: MedicineImportInvalid): string => {
  if (entry.reason === 'blank') return 'This profile entry is blank.'
  if (entry.reason === 'too_long') {
    return `This profile entry is longer than ${MEDICINE_LIMITS.name} characters.`
  }
  return 'This profile entry is not text.'
}

const invalidValue = (entry: MedicineImportInvalid): string => {
  if (typeof entry.value !== 'string') return 'Non-text profile entry'
  return entry.value.trim() || 'Blank profile entry'
}

const timesError = (times: readonly string[]): string | undefined => {
  if (times.length === 0 || times.every((time) => time.trim() === '')) {
    return 'Add at least one routine time.'
  }
  if (times.some((time) => time.trim() === '')) {
    return 'Fill in or remove each empty routine time.'
  }
  if (times.some((time) => !HHMM_PATTERN.test(time))) {
    return 'Use a valid HH:mm time for each routine time.'
  }
  if (new Set(times).size !== times.length) return 'Each routine time must be different.'
  if (times.length > MEDICINE_LIMITS.times) {
    return `Add at most ${MEDICINE_LIMITS.times} routine times.`
  }
  return undefined
}

/** Maps explicit user choices only. Start date stays absent and status is a new active record. */
const configurationFromForm = (form: CandidateForm): MedicineImportConfiguration => ({
  kind: form.kind as MedicineKind,
  scheduleMode: form.scheduleMode as ScheduleMode,
  ...(form.scheduleMode === 'scheduled' ? { times: form.times.map((time) => time as HHMM) } : {}),
  startDate: null,
  status: 'active',
})

/** A saved record's own setup; the hook reads only its legacy-log flag for matched names. */
const configurationFromMedicine = (medicine: Medicine): MedicineImportConfiguration => ({
  kind: medicine.kind,
  scheduleMode: medicine.scheduleMode,
  ...(medicine.times === undefined ? {} : { times: [...medicine.times] }),
  ...(medicine.weekdays === undefined ? {} : { weekdays: [...medicine.weekdays] }),
  ...(medicine.endDate === undefined ? {} : { endDate: medicine.endDate }),
  startDate: medicine.date,
  status: medicine.status,
})

const validateCandidate = (
  candidate: MedicineImportCandidate,
  form: CandidateForm,
): { errors: CandidateErrors } | { selection: MedicineImportSelection } => {
  const errors: CandidateErrors = {}
  if (form.kind === '') errors.kind = 'Choose medicine or supplement.'
  if (form.scheduleMode === '') errors.scheduleMode = 'Choose scheduled routine or as needed.'
  if (form.scheduleMode === 'scheduled') {
    const message = timesError(form.times)
    if (message) errors.times = message
  }
  if (Object.keys(errors).length > 0) return { errors }

  const draft = configurationFromForm(form)
  const configured = configureMedicineImport(candidate, draft)
  if ('error' in configured) {
    return {
      errors: { general: 'These choices could not be prepared for import. Review them and try again.' },
    }
  }
  return {
    selection: {
      candidate: { ...candidate },
      draft,
      ...(form.convertLegacyLogs ? { importLegacyLogs: true } : {}),
    },
  }
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} className="mt-1 font-body-sm text-body-sm text-error">
      {message}
    </p>
  )
}

function ImportCounts({
  report,
  heading,
  showConvertedLogs,
}: {
  report: Pick<MedicineImportExecutionReport, 'created' | 'matched' | 'skipped' | 'notImported' | 'convertedLogs'>
  heading: string
  showConvertedLogs: boolean
}) {
  const counts = [
    { label: 'Created', value: report.created },
    { label: 'Matched', value: report.matched },
    { label: 'Skipped', value: report.skipped },
    { label: 'Not imported', value: report.notImported },
  ] as const

  return (
    <section aria-labelledby="medicine-import-results-heading">
      <h3
        id="medicine-import-results-heading"
        className="font-title-md text-title-md text-on-surface"
      >
        {heading}
      </h3>
      <dl
        aria-label="Medicine import counts"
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
      {showConvertedLogs && (
        <p className="mt-2 font-body-sm text-body-sm text-on-surface-variant">
          Earlier checkmarks converted to medicine logs: {report.convertedLogs}
        </p>
      )}
      <p className="mt-2 font-body-sm text-body-sm text-on-surface-variant">
        Not imported counts invalid profile entries and earlier checkmarks that could not be
        converted. Those source entries stay unchanged.
      </p>
    </section>
  )
}

/**
 * Reviews and runs the non-destructive profile medicine import.
 *
 * Each distinct Normalized_Name is one candidate that needs the user's own kind and schedule mode,
 * plus routine times when scheduled. The plan is captured when the wizard opens, so reconciled
 * records cannot reshuffle the progress view; reopening shows imported names as already saved.
 * Choices stay in component state after a failure, and a retry resumes the hook's paused import.
 */
export function MedicineImportWizard({
  plan: livePlan,
  existing = [],
  report,
  action,
  actionError,
  actionLoading,
  retryAvailable,
  onImport,
  onRetry,
  onClose,
}: MedicineImportWizardProps) {
  const uid = useId()
  const [plan] = useState(() => livePlan)
  const [forms, setForms] = useState<Record<number, CandidateForm>>(() =>
    Object.fromEntries(livePlan.candidates.map((candidate) => [candidate.sourceIndex, emptyForm()])))
  const [matchedConvert, setMatchedConvert] = useState<Record<number, boolean>>({})
  const [errors, setErrors] = useState<Record<number, CandidateErrors>>({})
  const [validationError, setValidationError] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [localPending, setLocalPending] = useState(false)
  const [started, setStarted] = useState(false)
  const [submitted, setSubmitted] = useState<SubmittedImport | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focusRequest === 0) return
    contentRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [focusRequest])

  const existingById = new Map(existing.map((medicine) => [medicine.id, medicine]))
  const formFor = (sourceIndex: number): CandidateForm => forms[sourceIndex] ?? emptyForm()

  const hookError = action === 'import' ? actionError : null
  const running = localPending || (action === 'import' && actionLoading)
  const retryable = started && !running && hookError !== null &&
    (retryAvailable ?? hookError === MEDICINE_IMPORT_ERRORS.failed)
  const activeReport = started ? report : null
  const complete = started && !running && hookError === null && localError === null &&
    activeReport !== null && activeReport.incomplete === 0
  const locked = running || retryable || complete
  const activeError = validationError ?? hookError ?? localError

  const selectedCandidates = plan.candidates.filter((candidate) =>
    formFor(candidate.sourceIndex).include)
  const convertibleMatches = plan.matched.filter((match) => existingById.has(match.recordId))
  const selectedMatches = convertibleMatches.filter((match) => matchedConvert[match.sourceIndex])
  const liveSelectionCount = selectedCandidates.length + selectedMatches.length
  const hasWork = plan.candidates.length > 0 || convertibleMatches.length > 0

  const selectedCount = submitted?.selectedCount ?? selectedCandidates.length
  const baseSkipped = plan.skipped.length + plan.candidates.length - selectedCount
  const processedMedicines = activeReport
    ? clamp(
      activeReport.created +
        (activeReport.matched - plan.matched.length) +
        (activeReport.skipped - baseSkipped),
      0,
      selectedCount,
    )
    : 0
  const processedEntries = activeReport
    ? Math.max(
      0,
      processedMedicines + activeReport.convertedLogs +
        (activeReport.notImported - plan.invalid.length),
    )
    : 0
  const totalEntries = processedEntries + (activeReport?.incomplete ?? 0)
  const remainingText = (count: number) =>
    count === 1 ? '1 entry remains' : `${count} entries remain`

  const status = running
    ? `Medicine import in progress. ${processedEntries} of ${totalEntries} entries processed.`
    : retryable && activeReport
      ? `Medicine import paused. ${processedEntries} of ${totalEntries} entries processed; ${remainingText(activeReport.incomplete)}. Your choices are kept.`
      : complete && activeReport
        ? `Medicine import complete. Created ${activeReport.created}, matched ${activeReport.matched}, skipped ${activeReport.skipped}, not imported ${activeReport.notImported}.`
        : plan.candidates.length === 0
          ? 'No new medicine names to import. Saved names will not be duplicated.'
          : undefined

  const updateForm = (
    sourceIndex: number,
    change: (form: CandidateForm) => CandidateForm,
    clearedField?: keyof CandidateErrors,
  ) => {
    setForms((current) => ({ ...current, [sourceIndex]: change(current[sourceIndex] ?? emptyForm()) }))
    setValidationError(null)
    setErrors((current) => {
      const existingErrors = current[sourceIndex]
      if (!existingErrors) return current
      const next = { ...existingErrors }
      delete next.general
      if (clearedField) delete next[clearedField]
      return { ...current, [sourceIndex]: next }
    })
  }

  const runImport = async () => {
    if (locked) return
    const nextErrors: Record<number, CandidateErrors> = {}
    const selections: MedicineImportSelection[] = []

    for (const candidate of plan.candidates) {
      const form = formFor(candidate.sourceIndex)
      if (!form.include) continue
      const result = validateCandidate(candidate, form)
      if ('errors' in result) nextErrors[candidate.sourceIndex] = result.errors
      else selections.push(result.selection)
    }
    for (const match of selectedMatches) {
      const medicine = existingById.get(match.recordId)
      if (!medicine) continue
      selections.push({
        candidate: {
          sourceIndex: match.sourceIndex,
          name: match.name,
          normalizedName: match.normalizedName,
        },
        draft: configurationFromMedicine(medicine),
        importLegacyLogs: true,
      })
    }

    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      setValidationError(VALIDATION_ERROR)
      setFocusRequest((count) => count + 1)
      return
    }
    if (selections.length === 0) {
      setValidationError('Choose at least one medicine to import, or close this window.')
      return
    }

    selections.sort((left, right) => left.candidate.sourceIndex - right.candidate.sourceIndex)
    setValidationError(null)
    setLocalError(null)
    setSubmitted({
      selectedCount: selectedCandidates.length,
      convertLegacyLogs: selections.some((selection) => selection.importLegacyLogs === true),
    })
    setStarted(true)
    setLocalPending(true)
    try {
      // Null means nothing was attempted, so the choices become editable again.
      if ((await onImport(selections)) === null) setStarted(false)
    } catch {
      setStarted(false)
      setLocalError(IMPORT_ERROR)
    } finally {
      setLocalPending(false)
    }
  }

  const runRetry = async () => {
    if (!retryable) return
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

  const importLabel = selectedCandidates.length > 0
    ? `Import ${plural(selectedCandidates.length, 'medicine')}`
    : 'Convert earlier checkmarks'

  const actions = (
    <>
      <PillButton
        variant="ghost"
        disabled={running}
        onClick={onClose}
        data-care-dialog-initial-focus={!hasWork || complete ? '' : undefined}
      >
        {complete || !hasWork ? 'Done' : 'Close'}
      </PillButton>
      {retryable && (
        <PillButton onClick={() => void runRetry()} data-care-dialog-initial-focus>
          Retry remaining entries
        </PillButton>
      )}
      {!locked && hasWork && (
        <PillButton disabled={liveSelectionCount === 0} onClick={() => void runImport()}>
          {importLabel}
        </PillButton>
      )}
    </>
  )

  const candidateState = (candidate: MedicineImportCandidate, form: CandidateForm): string => {
    if (!form.include) return started ? 'Not selected — skipped' : 'Not selected'
    const order = selectedCandidates.findIndex((entry) => entry.sourceIndex === candidate.sourceIndex)
    if (started && order >= 0 && order < processedMedicines) {
      return 'Processed — no duplicate created'
    }
    if (started && running) return 'Waiting to import'
    if (started && retryable) return 'Not imported yet — retry will continue'
    return 'Choices required'
  }

  const renderCandidate = (candidate: MedicineImportCandidate) => {
    const form = formFor(candidate.sourceIndex)
    const fieldErrors = errors[candidate.sourceIndex] ?? {}
    const base = `${uid}-candidate-${candidate.sourceIndex}`
    // The space sits outside the hidden span so every accessible-name algorithm keeps it.
    const nameSuffix = <>{' '}<span className="sr-only">for {candidate.name}</span></>

    return (
      <li
        key={`candidate-${candidate.sourceIndex}`}
        aria-labelledby={`${base}-name`}
        className="min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest p-4"
      >
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-label-md text-label-md text-secondary">
              Profile entry {candidate.sourceIndex + 1}
            </p>
            <p
              id={`${base}-name`}
              className="mt-1 break-words font-title-md text-title-md text-on-surface"
            >
              {candidate.name}
            </p>
            <p className="mt-0.5 break-words font-body-sm text-body-sm text-on-surface-variant">
              Normalized match name: {candidate.normalizedName}
            </p>
          </div>
          <span className="rounded-full bg-secondary-fixed px-3 py-1 font-label-sm text-label-sm text-on-secondary-fixed-variant">
            {candidateState(candidate, form)}
          </span>
        </div>

        <label className="mt-3 flex min-h-11 items-center gap-3 font-body-md text-body-md text-on-surface">
          <input
            type="checkbox"
            checked={form.include}
            onChange={(event) => {
              const include = event.currentTarget.checked
              updateForm(candidate.sourceIndex, (current) => ({ ...current, include }))
              if (!include) {
                setErrors((current) => {
                  const next = { ...current }
                  delete next[candidate.sourceIndex]
                  return next
                })
              }
            }}
            className="h-5 w-5 accent-primary"
          />
          <span>Import this medicine{nameSuffix}</span>
        </label>

        {form.include && (
          <div className="mt-3 flex min-w-0 flex-col gap-4">
            <fieldset className="min-w-0">
              <legend className="font-label-md text-label-md text-on-surface">
                Kind (required){nameSuffix}
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {(['medicine', 'supplement'] as const).map((kind) => (
                  <label
                    key={kind}
                    className="flex min-h-11 items-center gap-2 rounded-full border border-hairline px-4 font-body-md text-body-md text-on-surface"
                  >
                    <input
                      type="radio"
                      name={`${base}-kind`}
                      value={kind}
                      checked={form.kind === kind}
                      aria-invalid={fieldErrors.kind ? true : undefined}
                      aria-describedby={fieldErrors.kind ? `${base}-kind-error` : undefined}
                      onChange={() =>
                        updateForm(candidate.sourceIndex, (current) => ({ ...current, kind }), 'kind')}
                      className="h-5 w-5 accent-primary"
                    />
                    {kind === 'medicine' ? 'Medicine' : 'Supplement'}
                  </label>
                ))}
              </div>
              <FieldError id={`${base}-kind-error`} message={fieldErrors.kind} />
            </fieldset>

            <fieldset className="min-w-0">
              <legend className="font-label-md text-label-md text-on-surface">
                Schedule (required){nameSuffix}
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {(['scheduled', 'as_needed'] as const).map((mode) => (
                  <label
                    key={mode}
                    className="flex min-h-11 items-center gap-2 rounded-full border border-hairline px-4 font-body-md text-body-md text-on-surface"
                  >
                    <input
                      type="radio"
                      name={`${base}-mode`}
                      value={mode}
                      checked={form.scheduleMode === mode}
                      aria-invalid={fieldErrors.scheduleMode ? true : undefined}
                      aria-describedby={fieldErrors.scheduleMode ? `${base}-mode-error` : undefined}
                      onChange={() => {
                        updateForm(
                          candidate.sourceIndex,
                          (current) => ({ ...current, scheduleMode: mode }),
                          'scheduleMode',
                        )
                        if (mode === 'as_needed') {
                          setErrors((current) => {
                            const next = { ...(current[candidate.sourceIndex] ?? {}) }
                            delete next.times
                            return { ...current, [candidate.sourceIndex]: next }
                          })
                        }
                      }}
                      className="h-5 w-5 accent-primary"
                    />
                    {mode === 'scheduled' ? 'Scheduled routine' : 'As needed'}
                  </label>
                ))}
              </div>
              <FieldError id={`${base}-mode-error`} message={fieldErrors.scheduleMode} />
            </fieldset>

            {form.scheduleMode === 'scheduled' && (
              <fieldset className="min-w-0">
                <legend className="font-label-md text-label-md text-on-surface">
                  Stored routine times (required){nameSuffix}
                </legend>
                <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                  Enter the routine times you want to keep. {SCHEDULE_STORAGE_NOTICE}{' '}
                  {MEDICINE_SAVE_REMINDER}
                </p>
                <ul className="mt-2 flex min-w-0 flex-col gap-2">
                  {form.times.map((time, index) => {
                    const inputId = `${base}-time-${index}`
                    const invalid = Boolean(fieldErrors.times)
                    return (
                      <li key={index} className="flex min-w-0 flex-wrap items-center gap-2">
                        <label htmlFor={inputId} className="font-body-md text-body-md text-on-surface">
                          Routine time {index + 1}
                          {nameSuffix}
                        </label>
                        <input
                          id={inputId}
                          type="time"
                          value={time}
                          aria-invalid={invalid ? true : undefined}
                          aria-describedby={fieldErrors.times ? `${base}-times-error` : undefined}
                          onChange={(event) => {
                            const value = event.currentTarget.value
                            updateForm(
                              candidate.sourceIndex,
                              (current) => ({
                                ...current,
                                times: current.times.map((entry, entryIndex) =>
                                  entryIndex === index ? value : entry),
                              }),
                              'times',
                            )
                          }}
                          className="min-h-11 min-w-0 rounded-xl border border-hairline bg-surface-container-lowest px-3 font-body-md text-body-md text-on-surface"
                        />
                        {form.times.length > 1 && (
                          <PillButton
                            variant="compactWhite"
                            className="min-h-11"
                            onClick={() =>
                              updateForm(
                                candidate.sourceIndex,
                                (current) => ({
                                  ...current,
                                  times: current.times.filter((_, entryIndex) => entryIndex !== index),
                                }),
                                'times',
                              )}
                          >
                            Remove{' '}<span className="sr-only">routine time {index + 1} for {candidate.name}</span>
                          </PillButton>
                        )}
                      </li>
                    )
                  })}
                </ul>
                <FieldError id={`${base}-times-error`} message={fieldErrors.times} />
                <PillButton
                  variant="micro"
                  className="mt-2 min-h-11"
                  disabled={form.times.length >= MEDICINE_LIMITS.times}
                  onClick={() =>
                    updateForm(
                      candidate.sourceIndex,
                      (current) => ({ ...current, times: [...current.times, ''] }),
                      'times',
                    )}
                >
                  Add routine time{nameSuffix}
                </PillButton>
              </fieldset>
            )}

            <div className="min-w-0">
              <label className="flex min-h-11 items-center gap-3 font-body-md text-body-md text-on-surface">
                <input
                  type="checkbox"
                  checked={form.convertLegacyLogs}
                  aria-describedby={`${base}-legacy-help`}
                  onChange={(event) => {
                    const convertLegacyLogs = event.currentTarget.checked
                    updateForm(candidate.sourceIndex, (current) => ({ ...current, convertLegacyLogs }))
                  }}
                  className="h-5 w-5 accent-primary"
                />
                <span>Also convert earlier checkmarks{nameSuffix}</span>
              </label>
              <p id={`${base}-legacy-help`} className="font-body-sm text-body-sm text-on-surface-variant">
                Optional. Only checkmarks with a valid past date, an HH:mm time, and a taken or
                skipped status are converted. The rest are counted as not imported. Earlier
                checkmarks stay unchanged.
              </p>
            </div>

            <FieldError id={`${base}-general-error`} message={fieldErrors.general} />
          </div>
        )}
      </li>
    )
  }

  const renderMatch = (match: MedicineImportMatch) => {
    const medicine = existingById.get(match.recordId)
    const base = `${uid}-matched-${match.sourceIndex}`
    return (
      <li
        key={`matched-${match.sourceIndex}`}
        className="min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest p-4"
      >
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-label-md text-label-md text-secondary">
              Profile entry {match.sourceIndex + 1}
            </p>
            <p className="mt-1 break-words font-title-md text-title-md text-on-surface">
              {match.name}
            </p>
          </div>
          <span className="rounded-full bg-secondary-fixed px-3 py-1 font-label-sm text-label-sm text-on-secondary-fixed-variant">
            Already saved — no duplicate will be created
          </span>
        </div>
        {medicine && (
          <div className="mt-2 min-w-0">
            <label className="flex min-h-11 items-center gap-3 font-body-md text-body-md text-on-surface">
              <input
                type="checkbox"
                checked={matchedConvert[match.sourceIndex] === true}
                aria-describedby={`${base}-legacy-help`}
                onChange={(event) => {
                  const checked = event.currentTarget.checked
                  setValidationError(null)
                  setMatchedConvert((current) => ({ ...current, [match.sourceIndex]: checked }))
                }}
                className="h-5 w-5 accent-primary"
              />
              <span>
                Convert earlier checkmarks{' '}<span className="sr-only">for {match.name}</span>
              </span>
            </label>
            <p id={`${base}-legacy-help`} className="font-body-sm text-body-sm text-on-surface-variant">
              Optional. Converted checkmarks link to your saved medicine. Already converted ones
              are not duplicated.
            </p>
          </div>
        )}
      </li>
    )
  }

  const invalidEntries = [...plan.invalid].sort((left, right) => left.sourceIndex - right.sourceIndex)
  const showPlanCheck = !started && plan.candidates.length === 0

  return (
    <CareDialog
      title="Import profile medicines"
      description="Choose how each medicine name from your profile should be saved before anything is created."
      onClose={onClose}
      pending={running}
      error={activeError}
      status={status}
      actions={actions}
      contentClassName="flex min-w-0 flex-col gap-5"
    >
      <div ref={contentRef} className="flex min-w-0 flex-col gap-5">
        <section className="min-w-0 rounded-2xl bg-tertiary-fixed px-4 py-3 text-on-tertiary-fixed">
          <h3 className="font-title-md text-title-md">Your profile stays unchanged</h3>
          <p className="mt-1 font-body-md text-body-md">
            Import creates separate medicine records. It does not edit or remove your profile
            medicine names or earlier checkmarks.
          </p>
          <p className="mt-2 font-body-sm text-body-sm text-on-tertiary-fixed-variant">
            Bloomly fills in nothing for you. Choose the kind and schedule for each medicine, and
            routine times for scheduled ones. Imported medicines start as active; you can add
            days, dates, clinician, reason, or notes later. {MEDICINE_SAVE_REMINDER}
          </p>
        </section>

        <section aria-labelledby="medicine-import-candidates-heading" className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3
              id="medicine-import-candidates-heading"
              className="font-title-md text-title-md text-on-surface"
            >
              New medicine names
            </h3>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              {plural(selectedCandidates.length, 'selected name')} of {plan.candidates.length}
            </p>
          </div>
          {plan.candidates.length === 0 ? (
            <p className="mt-3 rounded-2xl bg-surface-container-low px-4 py-3 font-body-md text-body-md text-on-surface-variant">
              No new medicine names were found in your profile.
            </p>
          ) : (
            <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
              <legend className="sr-only">Import choices</legend>
              <ul
                aria-labelledby="medicine-import-candidates-heading"
                className="mt-3 flex min-w-0 flex-col gap-3"
              >
                {plan.candidates.map(renderCandidate)}
              </ul>
            </fieldset>
          )}
        </section>

        {plan.matched.length > 0 && (
          <section aria-labelledby="medicine-import-matched-heading" className="min-w-0">
            <h3
              id="medicine-import-matched-heading"
              className="font-title-md text-title-md text-on-surface"
            >
              Already saved
            </h3>
            <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
              These names already match a saved medicine, active or archived.
            </p>
            <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
              <legend className="sr-only">Already saved choices</legend>
              <ul
                aria-labelledby="medicine-import-matched-heading"
                className="mt-3 flex min-w-0 flex-col gap-3"
              >
                {plan.matched.map(renderMatch)}
              </ul>
            </fieldset>
          </section>
        )}

        {plan.skipped.length > 0 && (
          <section aria-labelledby="medicine-import-skipped-heading" className="min-w-0">
            <h3
              id="medicine-import-skipped-heading"
              className="font-title-md text-title-md text-on-surface"
            >
              Repeated profile names
            </h3>
            <ul
              aria-labelledby="medicine-import-skipped-heading"
              className="mt-3 flex min-w-0 flex-col gap-2"
            >
              {plan.skipped.map((entry) => (
                <li
                  key={`skipped-${entry.sourceIndex}`}
                  className="min-w-0 rounded-2xl bg-surface-container-low px-4 py-3"
                >
                  <p className="font-label-md text-label-md text-on-surface-variant">
                    Profile entry {entry.sourceIndex + 1}
                  </p>
                  <p className="mt-1 break-words font-body-md text-body-md text-on-surface">
                    {entry.name}
                  </p>
                  <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
                    Repeats an earlier profile name — skipped.
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {invalidEntries.length > 0 && (
          <section aria-labelledby="medicine-import-invalid-heading" className="min-w-0">
            <h3
              id="medicine-import-invalid-heading"
              className="font-title-md text-title-md text-on-surface"
            >
              Profile entries that cannot be imported
            </h3>
            <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
              These entries are counted as not imported. They remain unchanged in your profile.
            </p>
            <ul
              aria-labelledby="medicine-import-invalid-heading"
              className="mt-3 flex min-w-0 flex-col gap-2"
            >
              {invalidEntries.map((entry) => (
                <li
                  key={`invalid-${entry.sourceIndex}`}
                  className="min-w-0 rounded-2xl bg-error-container px-4 py-3 text-on-error-container"
                >
                  <p className="font-label-md text-label-md">Profile entry {entry.sourceIndex + 1}</p>
                  <p className="mt-1 break-words font-body-md text-body-md">{invalidValue(entry)}</p>
                  <p className="mt-1 font-body-sm text-body-sm">{invalidReason(entry)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {started && activeReport && (
          <section aria-labelledby="medicine-import-progress-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3
                id="medicine-import-progress-heading"
                className="font-title-md text-title-md text-on-surface"
              >
                Import progress
              </h3>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                {processedEntries} of {totalEntries} processed
              </p>
            </div>
            <ProgressBar
              value={totalEntries === 0 ? 1 : processedEntries / totalEntries}
              label="Medicine import progress"
              className="mt-3"
            />
          </section>
        )}

        {started && activeReport && (
          <ImportCounts
            report={activeReport}
            heading={complete ? 'Import complete' : 'Current counts'}
            showConvertedLogs={submitted?.convertLegacyLogs === true}
          />
        )}
        {showPlanCheck && (
          <ImportCounts
            report={{
              created: 0,
              matched: plan.matched.length,
              skipped: plan.skipped.length,
              notImported: plan.invalid.length,
              convertedLogs: 0,
            }}
            heading="Import check"
            showConvertedLogs={false}
          />
        )}
      </div>
    </CareDialog>
  )
}
