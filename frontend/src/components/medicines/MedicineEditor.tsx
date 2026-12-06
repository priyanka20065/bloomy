import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { compareLocalDays, parseLocalDate } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import {
  MEDICAL_SAFETY_NOTICE,
  MEDICINE_LIMITS,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
  buildMedicine,
  type HHMM,
  type ISODate,
  type Medicine,
  type MedicineDraft,
  type MedicineKind,
  type MedicineStatus,
  type ScheduleMode,
} from '../../lib/medicines'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'

const KIND_OPTIONS: ReadonlyArray<{ value: MedicineKind; label: string }> = [
  { value: 'medicine', label: 'Medicine' },
  { value: 'supplement', label: 'Supplement' },
]

const MODE_OPTIONS: ReadonlyArray<{ value: ScheduleMode; label: string; hint: string }> = [
  {
    value: 'scheduled',
    label: 'At routine times',
    hint: 'Store the times you already follow.',
  },
  {
    value: 'as_needed',
    label: 'As needed',
    hint: 'No routine times are stored. You can log entries when you choose.',
  },
]

const STATUS_OPTIONS: ReadonlyArray<{ value: MedicineStatus; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
]

const CONTROL =
  'min-h-[52px] w-full min-w-0 rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60'

const TEXTAREA = `${CONTROL} resize-y py-3`

const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

const SAVE_FAILED = 'We could not save this medicine. Your draft is still here. Try again.'

const joinIds = (...ids: Array<string | false | null | undefined>): string | undefined => {
  const joined = ids.filter((id): id is string => typeof id === 'string' && id.length > 0).join(' ')
  return joined || undefined
}

type EditorField =
  | 'name'
  | 'kind'
  | 'scheduleMode'
  | 'times'
  | 'weekdays'
  | 'startDate'
  | 'endDate'
  | 'prescribingClinician'
  | 'reason'
  | 'note'
  | 'status'

type FieldErrors = Partial<Record<EditorField, string>>

const FIELD_ORDER: readonly EditorField[] = [
  'name',
  'kind',
  'scheduleMode',
  'times',
  'weekdays',
  'startDate',
  'endDate',
  'prescribingClinician',
  'reason',
  'note',
  'status',
]

type FieldA11y = {
  'aria-describedby'?: string
  'aria-invalid'?: true
}

interface FieldProps {
  id: string
  label: string
  required?: boolean
  hint?: ReactNode
  error?: string
  additionalDescriptionIds?: Array<string | false | null | undefined>
  children: (a11y: FieldA11y) => ReactNode
}

function Field({
  id,
  label,
  required = false,
  hint,
  error,
  additionalDescriptionIds = [],
  children,
}: FieldProps) {
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = joinIds(
    ...additionalDescriptionIds,
    hint !== null && hint !== undefined ? hintId : null,
    error ? errorId : null,
  )

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
        {required && (
          <span className="ml-1 font-body-sm text-body-sm text-on-surface-variant">
            (required)
          </span>
        )}
      </label>
      {children({
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })}
      {hint !== null && hint !== undefined && (
        <p id={hintId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}

function builderErrorField(error: string): EditorField | null {
  if (error.startsWith('name')) return 'name'
  if (error.startsWith('kind')) return 'kind'
  if (error.startsWith('scheduleMode')) return 'scheduleMode'
  if (error.startsWith('times')) return 'times'
  if (error.startsWith('weekdays')) return 'weekdays'
  if (error.startsWith('date')) return 'startDate'
  if (error.startsWith('endDate')) return 'endDate'
  if (error.startsWith('prescribingClinician')) return 'prescribingClinician'
  if (error.startsWith('reason')) return 'reason'
  if (error.startsWith('note')) return 'note'
  if (error.startsWith('status')) return 'status'
  return null
}

/** Editable form values. A retry draft is authoritative over the record it was made from. */
interface EditorValues {
  name: string
  kind: MedicineKind
  scheduleMode: ScheduleMode
  times: string[]
  weekdays: number[] | undefined
  startDate: string
  endDate: string
  prescribingClinician: string
  reason: string
  note: string
  status: MedicineStatus
}

function initialValues(
  medicine: Medicine | null,
  initialDraft: MedicineDraft | null | undefined,
): EditorValues {
  const source: Partial<MedicineDraft> = initialDraft
    ?? (medicine ? { ...medicine, startDate: medicine.date } : {})
  return {
    name: source.name ?? '',
    kind: source.kind ?? 'medicine',
    scheduleMode: source.scheduleMode ?? 'scheduled',
    times: source.times ? [...source.times] : [],
    weekdays: source.weekdays ? [...source.weekdays] : undefined,
    startDate: source.startDate ?? '',
    endDate: source.endDate ?? '',
    prescribingClinician: source.prescribingClinician ?? '',
    reason: source.reason ?? '',
    note: source.note ?? '',
    status: source.status ?? 'active',
  }
}

/**
 * Props handed to the schedule day/time controls that replace the single routine-time input.
 * The controls render and link `timesError` and `weekdaysError` themselves, and should mark the
 * invalid control with `aria-invalid` so a failed save can focus it.
 */
export interface MedicineScheduleRenderProps {
  /** Stable prefix for ids inside the schedule controls. */
  idPrefix: string
  /** Stored routine times as entered, in HH:mm. Blank entries are dropped on save. */
  times: readonly string[]
  /** Selected weekdays, Sunday 0 through Saturday 6. `undefined` means every day. */
  weekdays: readonly number[] | undefined
  setTimes(times: string[]): void
  setWeekdays(weekdays: number[] | undefined): void
  startDate: string
  endDate: string
  timesError?: string
  weekdaysError?: string
  disabled: boolean
}

export type MedicineEditorSaveResult = boolean | Medicine | null

export interface MedicineEditorProps {
  /** Existing medicine for edit mode. */
  medicine?: Medicine | null
  /** Retry values, such as the hook's `failedDraft`, applied only when the editor first mounts. */
  initialDraft?: MedicineDraft | null
  /** Usually the hook's `create` or `update`; a falsy result keeps the editor open with its draft. */
  onSave: (draft: MedicineDraft) => Promise<MedicineEditorSaveResult>
  onClose: () => void
  /** Action error supplied by the owning hook, such as `actionError`. */
  error?: string | null
  /** Non-focus-moving save status announced through CareDialog's polite live region. */
  status?: string | null
  /** Disables dismissal and Save while the owning hook is already running a request. */
  pending?: boolean
  onClearError?: () => void
  /** Replaces the single routine-time input in scheduled mode. */
  renderSchedule?: (props: MedicineScheduleRenderProps) => ReactNode
}

/**
 * Add or edit a medicine or supplement routine. The editor stores names, routine times, dates,
 * and notes only: it has no dose, dosage, strength, amount, quantity, or unit control.
 */
export function MedicineEditor({
  medicine = null,
  initialDraft,
  onSave,
  onClose,
  error = null,
  status = null,
  pending = false,
  onClearError,
  renderSchedule,
}: MedicineEditorProps) {
  const uid = useId()
  const formId = `${uid}-medicine-form`
  const nameId = `${uid}-name`
  const kindId = `${uid}-kind`
  const modeId = `${uid}-mode`
  const modeErrorId = `${uid}-mode-error`
  const timeId = `${uid}-time`
  const startId = `${uid}-start`
  const endId = `${uid}-end`
  const datesHelpId = `${uid}-dates-help`
  const clinicianId = `${uid}-clinician`
  const reasonId = `${uid}-reason`
  const noteId = `${uid}-note`
  const statusFieldId = `${uid}-status`
  const safetyId = `${uid}-safety`
  const reminderId = `${uid}-reminder`

  const [values, setValues] = useState<EditorValues>(() => initialValues(medicine, initialDraft))
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const controls = useRef<Partial<Record<EditorField, HTMLElement | null>>>({})
  const scheduleRef = useRef<HTMLDivElement>(null)
  const busy = pending || saving

  const clearErrors = (...fields: EditorField[]) => {
    setFieldErrors((current) => {
      if (!fields.some((field) => current[field] !== undefined)) return current
      const next = { ...current }
      for (const field of fields) delete next[field]
      return next
    })
    if (saveError) setSaveError(null)
    if (error) onClearError?.()
  }

  const change = <K extends keyof EditorValues>(
    key: K,
    value: EditorValues[K],
    ...cleared: EditorField[]
  ) => {
    setValues((current) => ({ ...current, [key]: value }))
    clearErrors(...cleared)
  }

  const focusFirstError = (errors: FieldErrors) => {
    const field = FIELD_ORDER.find((candidate) => errors[candidate] !== undefined)
    if (!field) return
    queueMicrotask(() => {
      if (field === 'times' || field === 'weekdays') {
        // Custom schedule controls own their inputs; focus the invalid one, else the first one.
        const wrapper = scheduleRef.current
        const target = wrapper
          ? wrapper.querySelector<HTMLElement>('[aria-invalid="true"]')
            ?? wrapper.querySelector<HTMLElement>('input, select, button')
          : controls.current.times
        target?.focus()
        return
      }
      controls.current[field]?.focus()
    })
  }

  const validate = (): { draft: MedicineDraft; errors: FieldErrors } => {
    const errors: FieldErrors = {}
    const name = values.name.trim()
    if (!name) errors.name = 'Enter a name.'
    else if (name.length > MEDICINE_LIMITS.name) {
      errors.name = `Name must be ${MEDICINE_LIMITS.name} characters or fewer.`
    }

    const scheduled = values.scheduleMode === 'scheduled'
    const times = values.times.map((time) => time.trim()).filter((time) => time !== '')
    if (scheduled) {
      if (times.length === 0) errors.times = 'Add at least one routine time.'
      else if (times.some((time) => !HHMM_PATTERN.test(time))) {
        errors.times = 'Enter each routine time as HH:mm.'
      } else if (new Set(times).size !== times.length) {
        errors.times = 'Each routine time must be different.'
      } else if (times.length > MEDICINE_LIMITS.times) {
        errors.times = `You can store up to ${MEDICINE_LIMITS.times} routine times.`
      }
      if (values.weekdays !== undefined && values.weekdays.length === 0) {
        errors.weekdays = 'Choose at least one day, or choose Every day.'
      }
    }

    const startValid = values.startDate === '' || parseLocalDate(values.startDate) !== null
    if (!startValid) errors.startDate = 'Enter a valid start date.'
    if (values.endDate !== '') {
      if (parseLocalDate(values.endDate) === null) errors.endDate = 'Enter a valid end date.'
      else if (
        values.startDate !== '' &&
        startValid &&
        compareLocalDays(values.endDate, values.startDate) < 0
      ) {
        errors.endDate = 'End date must be on or after the start date.'
      }
    }

    if (values.prescribingClinician.trim().length > MEDICINE_LIMITS.prescribingClinician) {
      errors.prescribingClinician =
        `Prescribing clinician must be ${MEDICINE_LIMITS.prescribingClinician} characters or fewer.`
    }
    if (values.reason.trim().length > MEDICINE_LIMITS.reason) {
      errors.reason = `Reason must be ${MEDICINE_LIMITS.reason} characters or fewer.`
    }
    if (values.note.length > MEDICINE_LIMITS.note) {
      errors.note = `Note must be ${MEDICINE_LIMITS.note} characters or fewer.`
    }

    const draft: MedicineDraft = {
      name: values.name,
      kind: values.kind,
      scheduleMode: values.scheduleMode,
      startDate: values.startDate || null,
      status: values.status,
    }
    if (scheduled) {
      draft.times = times as HHMM[]
      if (values.weekdays !== undefined) draft.weekdays = [...values.weekdays]
    }
    if (values.endDate) draft.endDate = values.endDate as ISODate
    if (values.prescribingClinician.trim()) draft.prescribingClinician = values.prescribingClinician
    if (values.reason.trim()) draft.reason = values.reason
    if (values.note !== '') draft.note = values.note

    if (Object.keys(errors).length === 0) {
      const { startDate, ...data } = draft
      const built = buildMedicine(data, startDate)
      if ('error' in built) {
        errors[builderErrorField(built.error) ?? 'name'] = built.error
      }
    }

    return { draft, errors }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return

    setSaveError(null)
    onClearError?.()
    const result = validate()
    if (Object.keys(result.errors).length > 0) {
      setFieldErrors(result.errors)
      focusFirstError(result.errors)
      return
    }

    setFieldErrors({})
    setSaving(true)
    try {
      const saved = await onSave(result.draft)
      if (saved) onClose()
      else setSaveError(SAVE_FAILED)
    } catch {
      setSaveError(SAVE_FAILED)
    } finally {
      setSaving(false)
    }
  }

  const scheduleError = fieldErrors.times ?? fieldErrors.weekdays
  const extraTimes = values.times.slice(1).filter((time) => time.trim() !== '')

  const scheduleControls = renderSchedule ? (
    <div ref={scheduleRef} className="min-w-0">
      {renderSchedule({
        idPrefix: `${uid}-schedule`,
        times: values.times,
        weekdays: values.weekdays,
        setTimes: (times) => change('times', [...times], 'times'),
        setWeekdays: (weekdays) =>
          change('weekdays', weekdays === undefined ? undefined : [...weekdays], 'weekdays'),
        startDate: values.startDate,
        endDate: values.endDate,
        timesError: fieldErrors.times,
        weekdaysError: fieldErrors.weekdays,
        disabled: busy,
      })}
    </div>
  ) : (
    <Field
      id={timeId}
      label="Routine time"
      required
      hint={
        <>
          {SCHEDULE_STORAGE_NOTICE}
          {extraTimes.length > 0 && ` Also stored: ${extraTimes.join(', ')}.`}
        </>
      }
      error={scheduleError}
    >
      {(a11y) => (
        <input
          {...a11y}
          id={timeId}
          ref={(node) => { controls.current.times = node }}
          type="time"
          required
          value={values.times[0] ?? ''}
          className={cn(CONTROL, scheduleError ? 'border-error' : 'border-hairline')}
          onChange={(event) =>
            change('times', [event.target.value, ...values.times.slice(1)], 'times', 'weekdays')
          }
        />
      )}
    </Field>
  )

  return (
    <CareDialog
      title={medicine ? 'Edit medicine' : 'Add medicine'}
      description="Record a medicine or supplement routine you already follow. Required fields are marked."
      onClose={onClose}
      pending={busy}
      error={error ?? saveError}
      status={busy ? 'Saving medicine.' : status}
      actions={
        <>
          <p
            id={reminderId}
            className="basis-full font-body-sm text-body-sm text-on-surface-variant"
          >
            {MEDICINE_SAVE_REMINDER}
          </p>
          <PillButton type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton
            type="submit"
            form={formId}
            disabled={busy}
            aria-describedby={reminderId}
          >
            {busy ? 'Saving…' : 'Save medicine'}
          </PillButton>
        </>
      }
      contentClassName="w-full"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)}>
        <div className="flex min-w-0 flex-col gap-5">
          <Field id={nameId} label="Name" required error={fieldErrors.name}>
            {(a11y) => (
              <input
                {...a11y}
                id={nameId}
                ref={(node) => { controls.current.name = node }}
                data-care-dialog-initial-focus
                required
                type="text"
                autoComplete="off"
                maxLength={MEDICINE_LIMITS.name}
                value={values.name}
                className={cn(CONTROL, fieldErrors.name ? 'border-error' : 'border-hairline')}
                onChange={(event) => change('name', event.target.value, 'name')}
              />
            )}
          </Field>

          <Field id={kindId} label="Kind" required error={fieldErrors.kind}>
            {(a11y) => (
              <select
                {...a11y}
                id={kindId}
                ref={(node) => { controls.current.kind = node }}
                required
                value={values.kind}
                className={cn(CONTROL, fieldErrors.kind ? 'border-error' : 'border-hairline')}
                onChange={(event) => change('kind', event.target.value as MedicineKind, 'kind')}
              >
                {KIND_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            )}
          </Field>

          <fieldset
            aria-describedby={fieldErrors.scheduleMode ? modeErrorId : undefined}
            className="min-w-0 rounded-2xl border border-hairline p-4"
          >
            <legend className="px-1 font-label-lg text-label-lg text-on-surface">
              Schedule
              <span className="ml-1 font-body-sm text-body-sm text-on-surface-variant">
                (required)
              </span>
            </legend>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {MODE_OPTIONS.map((option, index) => {
                const optionId = `${modeId}-${option.value}`
                const checked = values.scheduleMode === option.value
                return (
                  <div
                    key={option.value}
                    className={cn(
                      'min-w-0 rounded-2xl border px-3 py-2 focus-within:shadow-ring',
                      checked ? 'border-primary-container bg-blush' : 'border-hairline',
                    )}
                  >
                    <label
                      htmlFor={optionId}
                      className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 font-label-lg text-label-lg text-on-surface"
                    >
                      <input
                        id={optionId}
                        ref={index === 0 ? (node) => { controls.current.scheduleMode = node } : undefined}
                        type="radio"
                        name={modeId}
                        value={option.value}
                        checked={checked}
                        required
                        aria-describedby={joinIds(
                          `${optionId}-hint`,
                          fieldErrors.scheduleMode ? modeErrorId : null,
                        )}
                        aria-invalid={fieldErrors.scheduleMode ? true : undefined}
                        className="h-5 w-5 shrink-0 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                        onChange={() =>
                          change('scheduleMode', option.value, 'scheduleMode', 'times', 'weekdays')
                        }
                      />
                      <span className="min-w-0">{option.label}</span>
                    </label>
                    <p
                      id={`${optionId}-hint`}
                      className="pb-1 pl-8 font-body-sm text-body-sm text-on-surface-variant"
                    >
                      {option.hint}
                    </p>
                  </div>
                )
              })}
            </div>
            {fieldErrors.scheduleMode && (
              <p id={modeErrorId} role="alert" className="mt-2 font-body-sm text-body-sm text-error">
                {fieldErrors.scheduleMode}
              </p>
            )}
            {values.scheduleMode === 'scheduled' && (
              <div className="mt-4 min-w-0">
                {scheduleControls}
              </div>
            )}
          </fieldset>

          <fieldset className="min-w-0 rounded-2xl border border-hairline p-4">
            <legend className="px-1 font-label-lg text-label-lg text-on-surface">Dates</legend>
            <p id={datesHelpId} className="mb-4 font-body-sm text-body-sm text-on-surface-variant">
              Optional. Leave a date blank if the routine has no fixed start or end.
            </p>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                id={startId}
                label="Start date"
                error={fieldErrors.startDate}
                additionalDescriptionIds={[datesHelpId]}
              >
                {(a11y) => (
                  <input
                    {...a11y}
                    id={startId}
                    ref={(node) => { controls.current.startDate = node }}
                    type="date"
                    value={values.startDate}
                    className={cn(
                      CONTROL,
                      fieldErrors.startDate ? 'border-error' : 'border-hairline',
                    )}
                    onChange={(event) =>
                      change('startDate', event.target.value, 'startDate', 'endDate')
                    }
                  />
                )}
              </Field>

              <Field
                id={endId}
                label="End date"
                hint="On or after the start date."
                error={fieldErrors.endDate}
                additionalDescriptionIds={[datesHelpId]}
              >
                {(a11y) => (
                  <input
                    {...a11y}
                    id={endId}
                    ref={(node) => { controls.current.endDate = node }}
                    type="date"
                    min={values.startDate || undefined}
                    value={values.endDate}
                    className={cn(CONTROL, fieldErrors.endDate ? 'border-error' : 'border-hairline')}
                    onChange={(event) => change('endDate', event.target.value, 'endDate')}
                  />
                )}
              </Field>
            </div>
          </fieldset>

          <Field
            id={clinicianId}
            label="Prescribing clinician"
            hint="Optional"
            error={fieldErrors.prescribingClinician}
          >
            {(a11y) => (
              <input
                {...a11y}
                id={clinicianId}
                ref={(node) => { controls.current.prescribingClinician = node }}
                type="text"
                autoComplete="off"
                maxLength={MEDICINE_LIMITS.prescribingClinician}
                value={values.prescribingClinician}
                className={cn(
                  CONTROL,
                  fieldErrors.prescribingClinician ? 'border-error' : 'border-hairline',
                )}
                onChange={(event) =>
                  change('prescribingClinician', event.target.value, 'prescribingClinician')
                }
              />
            )}
          </Field>

          <Field
            id={reasonId}
            label="Reason"
            hint={`Optional. ${values.reason.length}/${MEDICINE_LIMITS.reason} characters`}
            error={fieldErrors.reason}
          >
            {(a11y) => (
              <textarea
                {...a11y}
                id={reasonId}
                ref={(node) => { controls.current.reason = node }}
                rows={3}
                maxLength={MEDICINE_LIMITS.reason}
                value={values.reason}
                className={cn(TEXTAREA, fieldErrors.reason ? 'border-error' : 'border-hairline')}
                onChange={(event) => change('reason', event.target.value, 'reason')}
              />
            )}
          </Field>

          <Field
            id={noteId}
            label="Note"
            hint={`Optional. ${values.note.length}/${MEDICINE_LIMITS.note} characters`}
            error={fieldErrors.note}
          >
            {(a11y) => (
              <textarea
                {...a11y}
                id={noteId}
                ref={(node) => { controls.current.note = node }}
                rows={4}
                maxLength={MEDICINE_LIMITS.note}
                value={values.note}
                className={cn(TEXTAREA, fieldErrors.note ? 'border-error' : 'border-hairline')}
                onChange={(event) => change('note', event.target.value, 'note')}
              />
            )}
          </Field>

          <Field
            id={statusFieldId}
            label="Status"
            required
            hint="Archived medicines stay in your history and are left out of Today and Upcoming."
            error={fieldErrors.status}
          >
            {(a11y) => (
              <select
                {...a11y}
                id={statusFieldId}
                ref={(node) => { controls.current.status = node }}
                required
                value={values.status}
                className={cn(CONTROL, fieldErrors.status ? 'border-error' : 'border-hairline')}
                onChange={(event) =>
                  change('status', event.target.value as MedicineStatus, 'status')
                }
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            )}
          </Field>

          <section
            aria-labelledby={`${safetyId}-heading`}
            className="min-w-0 rounded-2xl bg-surface-container-low px-4 py-3"
          >
            <h3
              id={`${safetyId}-heading`}
              className="font-label-lg text-label-lg text-on-surface"
            >
              Medical safety
            </h3>
            <p id={safetyId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
              {MEDICAL_SAFETY_NOTICE}
            </p>
          </section>
        </div>
      </form>
    </CareDialog>
  )
}
