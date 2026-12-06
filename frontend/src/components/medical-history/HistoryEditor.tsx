import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { compareLocalDays, localDay, parseLocalDate } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import {
  ALLERGY_SEVERITIES,
  HISTORY_KINDS,
  HISTORY_LIMITS,
  HISTORY_STATUSES,
  buildMedicalHistory,
  type AllergySeverity,
  type HistoryDraft,
  type HistoryKind,
  type HistorySource,
  type HistoryStatus,
  type MedicalHistoryRecord,
} from '../../lib/medicalHistory'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'
import { HistorySourceLabel } from './HistorySourceLabel'

const KIND_LABELS: Record<HistoryKind, string> = {
  condition: 'Condition',
  allergy: 'Allergy',
  procedure: 'Procedure',
  surgery: 'Surgery',
  hospitalization: 'Hospitalization',
  vaccination: 'Vaccination',
  injury: 'Injury',
  family_history: 'Family history',
  other: 'Other',
}

const STATUS_LABELS: Record<HistoryStatus, string> = {
  active: 'Active',
  resolved: 'Resolved',
  ongoing: 'Ongoing',
  unknown: 'Unknown',
}

const SEVERITY_LABELS: Record<AllergySeverity, string> = {
  mild: 'Mild',
  moderate: 'Moderate',
  severe: 'Severe',
  unknown: 'Unknown',
}

const CONTROL =
  'min-h-[52px] w-full min-w-0 rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60'

const TEXTAREA = `${CONTROL} resize-y py-3`

const hasOwn = (value: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(value, key)

const optionalTrimmed = (value: string): string | undefined =>
  value.trim() ? value : undefined

const optionalNotes = (value: string): string | undefined =>
  value === '' ? undefined : value

const joinIds = (...ids: Array<string | false | null | undefined>): string | undefined => {
  const joined = ids.filter((id): id is string => typeof id === 'string' && id.length > 0).join(' ')
  return joined || undefined
}

type CommonField =
  | 'kind'
  | 'title'
  | 'status'
  | 'reaction'
  | 'severity'
  | 'date'
  | 'year'
  | 'dateChoice'
  | 'dateUncertain'
  | 'clinician'
  | 'place'
  | 'notes'
  | 'tags'

type FieldErrors = Partial<Record<CommonField, string>>
type FocusableField = Exclude<CommonField, 'dateChoice'>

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

function initialValue<K extends keyof HistoryDraft>(
  initialDraft: HistoryDraft | null | undefined,
  key: K,
  fallback: HistoryDraft[K],
): HistoryDraft[K] {
  return initialDraft && hasOwn(initialDraft, key) ? initialDraft[key] : fallback
}

function builderErrorField(error: string): FocusableField | null {
  if (error.startsWith('kind')) return 'kind'
  if (error.startsWith('title')) return 'title'
  if (error.startsWith('status')) return 'status'
  if (error.startsWith('reaction')) return 'reaction'
  if (error.startsWith('severity')) return 'severity'
  if (error.startsWith('dateUncertain')) return 'dateUncertain'
  if (error.startsWith('date')) return 'date'
  if (error.startsWith('year')) return 'year'
  if (error.startsWith('clinician')) return 'clinician'
  if (error.startsWith('place')) return 'place'
  if (error.startsWith('notes')) return 'notes'
  if (error.startsWith('tags')) return 'tags'
  return null
}

export type HistoryEditorSaveResult = boolean | MedicalHistoryRecord | null

export interface HistoryEditorProps {
  /** Existing record for edit mode. Its archive and source values are preserved, not user-editable. */
  record?: MedicalHistoryRecord | null
  /** Optional retry values, applied only when the editor first mounts. */
  initialDraft?: HistoryDraft | null
  onSave: (draft: HistoryDraft) => Promise<HistoryEditorSaveResult>
  onClose: () => void
  /** Action error supplied by the owning hook. Draft fields remain mounted while it is shown. */
  error?: string | null
  /** Non-focus-moving save status announced through CareDialog's polite live region. */
  status?: string | null
  /** Allows the owning hook to disable dismissal while a request is already running. */
  pending?: boolean
  onClearError?: () => void
}

/**
 * Medical History editor with conditional allergy details, canonical tag controls, and visible
 * source provenance. Record-level archive/source values remain read-only and are preserved.
 */
export function HistoryEditor({
  record = null,
  initialDraft,
  onSave,
  onClose,
  error = null,
  status = null,
  pending = false,
  onClearError,
}: HistoryEditorProps) {
  const uid = useId()
  const formId = `${uid}-history-form`
  const kindId = `${uid}-kind`
  const titleId = `${uid}-title`
  const statusId = `${uid}-status`
  const reactionId = `${uid}-reaction`
  const severityId = `${uid}-severity`
  const dateId = `${uid}-date`
  const yearId = `${uid}-year`
  const dateHelpId = `${uid}-date-help`
  const dateChoiceErrorId = `${uid}-date-choice-error`
  const uncertainId = `${uid}-date-uncertain`
  const uncertainHintId = `${uid}-date-uncertain-hint`
  const uncertainErrorId = `${uid}-date-uncertain-error`
  const clinicianId = `${uid}-clinician`
  const placeId = `${uid}-place`
  const notesId = `${uid}-notes`
  const tagsId = `${uid}-tags`
  const tagsCountId = `${uid}-tags-count`

  const [kind, setKind] = useState<HistoryKind>(() =>
    initialValue(initialDraft, 'kind', record?.kind ?? 'condition') ?? 'condition',
  )
  const [title, setTitle] = useState(() =>
    initialValue(initialDraft, 'title', record?.title ?? '') ?? '',
  )
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus | ''>(() =>
    initialValue(initialDraft, 'status', record?.status) ?? '',
  )
  const [reaction, setReaction] = useState(() =>
    kind === 'allergy'
      ? initialValue(initialDraft, 'reaction', record?.reaction ?? '') ?? ''
      : '',
  )
  const [severity, setSeverity] = useState<AllergySeverity | ''>(() =>
    kind === 'allergy'
      ? initialValue(initialDraft, 'severity', record?.severity) ?? ''
      : '',
  )
  const [exactDate, setExactDate] = useState(() =>
    initialValue(initialDraft, 'date', record?.date ?? null) ?? '',
  )
  const [year, setYear] = useState(() => {
    const value = initialValue(initialDraft, 'year', record?.year)
    return value === undefined ? '' : String(value)
  })
  const [dateUncertain, setDateUncertain] = useState(() =>
    initialValue(initialDraft, 'dateUncertain', record?.dateUncertain ?? false) ?? false,
  )
  const [clinician, setClinician] = useState(() =>
    initialValue(initialDraft, 'clinician', record?.clinician ?? '') ?? '',
  )
  const [place, setPlace] = useState(() =>
    initialValue(initialDraft, 'place', record?.place ?? '') ?? '',
  )
  const [notes, setNotes] = useState(() =>
    initialValue(initialDraft, 'notes', record?.notes ?? '') ?? '',
  )
  const [tags, setTags] = useState<string[]>(() => {
    const value = initialValue(initialDraft, 'tags', record?.tags)
    return value === undefined ? [] : [...value]
  })
  const [tagInput, setTagInput] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const controls = useRef<Partial<Record<FocusableField, HTMLElement | null>>>({})

  // Source and archive state are record-level controls elsewhere. Editing must never silently
  // turn an imported item into a user-entered item or restore/archive it as a side effect.
  const source: HistorySource = record?.source ?? 'user_entered'
  const archived = record?.archived ?? false
  const hadTagsField =
    (initialDraft !== null && initialDraft !== undefined && hasOwn(initialDraft, 'tags')) ||
    record?.tags !== undefined
  const busy = pending || saving
  const today = localDay()
  const currentYear = parseLocalDate(today)!.year

  const clearErrors = (...fields: CommonField[]) => {
    setFieldErrors((current) => {
      if (!fields.some((field) => current[field] !== undefined)) return current
      const next = { ...current }
      for (const field of fields) delete next[field]
      return next
    })
    if (saveError) setSaveError(null)
    if (error) onClearError?.()
  }

  const setTagFieldError = (message: string) => {
    setFieldErrors((current) => ({ ...current, tags: message }))
    if (saveError) setSaveError(null)
    if (error) onClearError?.()
  }

  const addTag = () => {
    const tag = tagInput.trim()
    if (!tag) {
      setTagFieldError('Enter a tag before adding it.')
      return
    }
    if (tag.length > HISTORY_LIMITS.tag) {
      setTagFieldError(`Tags must be ${HISTORY_LIMITS.tag} characters or fewer.`)
      return
    }
    if (tags.includes(tag)) {
      setTagFieldError('Tags must be unique.')
      return
    }
    if (tags.length >= HISTORY_LIMITS.tags) {
      setTagFieldError(`You can add up to ${HISTORY_LIMITS.tags} tags.`)
      return
    }

    setTags((current) => [...current, tag])
    setTagInput('')
    clearErrors('tags')
  }

  const removeTag = (index: number) => {
    setTags((current) => current.filter((_, currentIndex) => currentIndex !== index))
    clearErrors('tags')
  }

  const focusFirstError = (errors: FieldErrors) => {
    const order: CommonField[] = [
      'kind',
      'title',
      'status',
      'reaction',
      'severity',
      'dateChoice',
      'date',
      'year',
      'dateUncertain',
      'clinician',
      'place',
      'notes',
      'tags',
    ]
    const field = order.find((candidate) => errors[candidate] !== undefined)
    const focusField: FocusableField | undefined = field === 'dateChoice' ? 'date' : field
    if (focusField) queueMicrotask(() => controls.current[focusField]?.focus())
  }

  const validate = (): { draft: HistoryDraft; errors: FieldErrors } => {
    const errors: FieldErrors = {}
    const currentDay = localDay()
    const maximumYear = parseLocalDate(currentDay)!.year
    const rawYear = year.trim()
    let parsedYear: number | undefined

    if (!title.trim()) errors.title = 'Enter a title.'
    else if (title.trim().length > HISTORY_LIMITS.title) {
      errors.title = `Title must be ${HISTORY_LIMITS.title} characters or fewer.`
    }

    if (exactDate && rawYear) {
      errors.dateChoice = 'Choose either an exact date or a year, not both.'
    } else {
      if (exactDate) {
        if (parseLocalDate(exactDate) === null) errors.date = 'Enter a valid exact date.'
        else if (compareLocalDays(exactDate, currentDay) > 0) {
          errors.date = 'Exact date cannot be in the future.'
        }
      }

      if (rawYear) {
        const value = Number(rawYear)
        if (
          !Number.isInteger(value) ||
          value < HISTORY_LIMITS.yearMin ||
          value > maximumYear
        ) {
          errors.year = `Enter a whole year from ${HISTORY_LIMITS.yearMin} through ${maximumYear}.`
        } else {
          parsedYear = value
        }
      }
    }

    if (dateUncertain && !exactDate && !rawYear) {
      errors.dateUncertain = 'Add an exact date or year before marking the date as uncertain.'
    }
    if (clinician.trim().length > HISTORY_LIMITS.clinician) {
      errors.clinician = `Clinician must be ${HISTORY_LIMITS.clinician} characters or fewer.`
    }
    if (place.trim().length > HISTORY_LIMITS.place) {
      errors.place = `Place must be ${HISTORY_LIMITS.place} characters or fewer.`
    }
    if (notes.length > HISTORY_LIMITS.notes) {
      errors.notes = `Notes must be ${HISTORY_LIMITS.notes} characters or fewer.`
    }
    if (kind === 'allergy' && reaction.length > HISTORY_LIMITS.reaction) {
      errors.reaction = `Reaction must be ${HISTORY_LIMITS.reaction} characters or fewer.`
    }

    const submittedTags = tagInput === '' ? [...tags] : [...tags, tagInput]
    const canonicalTags = submittedTags.map((tag) => tag.trim())
    if (canonicalTags.length > HISTORY_LIMITS.tags) {
      errors.tags = `You can add up to ${HISTORY_LIMITS.tags} tags.`
    } else {
      const seen = new Set<string>()
      for (const tag of canonicalTags) {
        if (!tag || tag.length > HISTORY_LIMITS.tag) {
          errors.tags = `Each tag must be 1 to ${HISTORY_LIMITS.tag} characters.`
          break
        }
        if (seen.has(tag)) {
          errors.tags = 'Tags must be unique.'
          break
        }
        seen.add(tag)
      }
    }

    const includeTags = canonicalTags.length > 0 || hadTagsField
    const draft: HistoryDraft = {
      kind,
      title,
      status: historyStatus || undefined,
      date: exactDate || null,
      year: parsedYear,
      dateUncertain,
      clinician: optionalTrimmed(clinician),
      place: optionalTrimmed(place),
      notes: optionalNotes(notes),
      archived,
      source,
      ...(includeTags ? { tags: canonicalTags } : {}),
      ...(kind === 'allergy'
        ? {
            reaction: optionalNotes(reaction),
            severity: severity || undefined,
          }
        : {}),
    }

    if (Object.keys(errors).length === 0) {
      const { date, ...data } = draft
      const built = buildMedicalHistory(data, date ?? null)
      if ('error' in built) {
        const field = builderErrorField(built.error)
        if (field) errors[field] = built.error
        else errors.title = built.error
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
    if (result.draft.tags !== undefined) setTags([...result.draft.tags])
    if (tagInput !== '') setTagInput('')
    setSaving(true)
    try {
      const saved = await onSave(result.draft)
      if (saved) onClose()
      else setSaveError('The history item could not be saved. Your changes are still here. Try again.')
    } catch {
      setSaveError('The history item could not be saved. Your changes are still here. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <CareDialog
      title={record ? 'Edit history item' : 'Add history item'}
      description="Add or update information in your personal history. Required fields are marked."
      onClose={onClose}
      pending={busy}
      error={error ?? saveError}
      status={busy ? 'Saving history item.' : status}
      actions={
        <>
          <PillButton type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton type="submit" form={formId} disabled={busy}>
            {busy ? 'Saving…' : 'Save history item'}
          </PillButton>
        </>
      }
      contentClassName="w-full"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)}>
        <div className="flex min-w-0 flex-col gap-5">
          <div
            aria-label="History item source"
            className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl bg-surface-container-low px-4 py-3"
          >
            <span className="font-label-lg text-label-lg text-on-surface">Source</span>
            <HistorySourceLabel source={source} />
          </div>

          <Field id={kindId} label="Kind" required error={fieldErrors.kind}>
            {(a11y) => (
              <select
                {...a11y}
                id={kindId}
                ref={(node) => { controls.current.kind = node }}
                required
                value={kind}
                className={cn(CONTROL, fieldErrors.kind ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  const nextKind = event.target.value as HistoryKind
                  setKind(nextKind)
                  if (nextKind !== 'allergy') {
                    setReaction('')
                    setSeverity('')
                  }
                  clearErrors('kind', 'reaction', 'severity')
                }}
              >
                {HISTORY_KINDS.map((value) => (
                  <option key={value} value={value}>{KIND_LABELS[value]}</option>
                ))}
              </select>
            )}
          </Field>

          <Field id={titleId} label="Title" required error={fieldErrors.title}>
            {(a11y) => (
              <input
                {...a11y}
                id={titleId}
                ref={(node) => { controls.current.title = node }}
                data-care-dialog-initial-focus
                required
                type="text"
                autoComplete="off"
                maxLength={HISTORY_LIMITS.title}
                value={title}
                className={cn(CONTROL, fieldErrors.title ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  setTitle(event.target.value)
                  clearErrors('title')
                }}
              />
            )}
          </Field>

          <Field
            id={statusId}
            label="Status"
            hint="Choose a status only if it helps you organize this item."
            error={fieldErrors.status}
          >
            {(a11y) => (
              <select
                {...a11y}
                id={statusId}
                ref={(node) => { controls.current.status = node }}
                value={historyStatus}
                className={cn(CONTROL, fieldErrors.status ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  setHistoryStatus(event.target.value as HistoryStatus | '')
                  clearErrors('status')
                }}
              >
                <option value="">Not specified</option>
                {HISTORY_STATUSES.map((value) => (
                  <option key={value} value={value}>{STATUS_LABELS[value]}</option>
                ))}
              </select>
            )}
          </Field>

          {kind === 'allergy' && (
            <fieldset className="min-w-0 rounded-2xl border border-hairline bg-surface-container-low/50 p-4">
              <legend className="px-1 font-label-lg text-label-lg text-on-surface">
                Allergy details
              </legend>
              <p className="mb-4 font-body-sm text-body-sm text-on-surface-variant">
                Optional details are stored as part of this personal history entry.
              </p>
              <div className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2">
                <Field
                  id={reactionId}
                  label="Reaction"
                  hint={`${reaction.length}/${HISTORY_LIMITS.reaction} characters`}
                  error={fieldErrors.reaction}
                >
                  {(a11y) => (
                    <textarea
                      {...a11y}
                      id={reactionId}
                      ref={(node) => { controls.current.reaction = node }}
                      rows={4}
                      maxLength={HISTORY_LIMITS.reaction}
                      value={reaction}
                      className={cn(
                        TEXTAREA,
                        fieldErrors.reaction ? 'border-error' : 'border-hairline',
                      )}
                      onChange={(event) => {
                        setReaction(event.target.value)
                        clearErrors('reaction')
                      }}
                    />
                  )}
                </Field>

                <Field
                  id={severityId}
                  label="Severity"
                  hint="Choose only what was entered or imported for this item."
                  error={fieldErrors.severity}
                >
                  {(a11y) => (
                    <select
                      {...a11y}
                      id={severityId}
                      ref={(node) => { controls.current.severity = node }}
                      value={severity}
                      className={cn(
                        CONTROL,
                        fieldErrors.severity ? 'border-error' : 'border-hairline',
                      )}
                      onChange={(event) => {
                        setSeverity(event.target.value as AllergySeverity | '')
                        clearErrors('severity')
                      }}
                    >
                      <option value="">Not specified</option>
                      {ALLERGY_SEVERITIES.map((value) => (
                        <option key={value} value={value}>{SEVERITY_LABELS[value]}</option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
            </fieldset>
          )}

          <fieldset className="min-w-0 rounded-2xl border border-hairline p-4">
            <legend className="px-1 font-label-lg text-label-lg text-on-surface">
              When did this happen?
            </legend>
            <p id={dateHelpId} className="mb-4 font-body-sm text-body-sm text-on-surface-variant">
              Use either an exact date or a year. Leave both blank if you do not know.
            </p>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                id={dateId}
                label="Exact date"
                error={fieldErrors.date}
                additionalDescriptionIds={[
                  dateHelpId,
                  fieldErrors.dateChoice ? dateChoiceErrorId : null,
                ]}
              >
                {(a11y) => (
                  <input
                    {...a11y}
                    id={dateId}
                    ref={(node) => { controls.current.date = node }}
                    type="date"
                    max={today}
                    value={exactDate}
                    className={cn(
                      CONTROL,
                      fieldErrors.date || fieldErrors.dateChoice ? 'border-error' : 'border-hairline',
                    )}
                    aria-invalid={fieldErrors.date || fieldErrors.dateChoice ? true : undefined}
                    onChange={(event) => {
                      setExactDate(event.target.value)
                      clearErrors('date', 'dateChoice', 'dateUncertain')
                    }}
                  />
                )}
              </Field>

              <Field
                id={yearId}
                label="Year"
                error={fieldErrors.year}
                additionalDescriptionIds={[
                  dateHelpId,
                  fieldErrors.dateChoice ? dateChoiceErrorId : null,
                ]}
              >
                {(a11y) => (
                  <input
                    {...a11y}
                    id={yearId}
                    ref={(node) => { controls.current.year = node }}
                    type="number"
                    inputMode="numeric"
                    min={HISTORY_LIMITS.yearMin}
                    max={currentYear}
                    step={1}
                    value={year}
                    className={cn(
                      CONTROL,
                      fieldErrors.year || fieldErrors.dateChoice ? 'border-error' : 'border-hairline',
                    )}
                    aria-invalid={fieldErrors.year || fieldErrors.dateChoice ? true : undefined}
                    onChange={(event) => {
                      setYear(event.target.value)
                      clearErrors('year', 'dateChoice', 'dateUncertain')
                    }}
                  />
                )}
              </Field>
            </div>
            {fieldErrors.dateChoice && (
              <p
                id={dateChoiceErrorId}
                role="alert"
                className="mt-2 font-body-sm text-body-sm text-error"
              >
                {fieldErrors.dateChoice}
              </p>
            )}

            <div className="mt-4">
              <label
                htmlFor={uncertainId}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl px-2 font-label-lg text-label-lg text-on-surface focus-within:shadow-ring"
              >
                <input
                  id={uncertainId}
                  ref={(node) => { controls.current.dateUncertain = node }}
                  type="checkbox"
                  checked={dateUncertain}
                  aria-invalid={fieldErrors.dateUncertain ? true : undefined}
                  aria-describedby={joinIds(
                    uncertainHintId,
                    fieldErrors.dateUncertain ? uncertainErrorId : null,
                  )}
                  className="h-5 w-5 shrink-0 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  onChange={(event) => {
                    setDateUncertain(event.target.checked)
                    clearErrors('dateUncertain')
                  }}
                />
                Date is uncertain
              </label>
              <p
                id={uncertainHintId}
                className="mt-1 px-2 font-body-sm text-body-sm text-on-surface-variant"
              >
                Select this only when the exact date or year you entered is uncertain.
              </p>
              {fieldErrors.dateUncertain && (
                <p
                  id={uncertainErrorId}
                  role="alert"
                  className="mt-1 px-2 font-body-sm text-body-sm text-error"
                >
                  {fieldErrors.dateUncertain}
                </p>
              )}
            </div>
          </fieldset>

          <div className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2">
            <Field
              id={clinicianId}
              label="Clinician"
              hint="Optional"
              error={fieldErrors.clinician}
            >
              {(a11y) => (
                <input
                  {...a11y}
                  id={clinicianId}
                  ref={(node) => { controls.current.clinician = node }}
                  type="text"
                  autoComplete="off"
                  maxLength={HISTORY_LIMITS.clinician}
                  value={clinician}
                  className={cn(CONTROL, fieldErrors.clinician ? 'border-error' : 'border-hairline')}
                  onChange={(event) => {
                    setClinician(event.target.value)
                    clearErrors('clinician')
                  }}
                />
              )}
            </Field>

            <Field id={placeId} label="Place" hint="Optional" error={fieldErrors.place}>
              {(a11y) => (
                <input
                  {...a11y}
                  id={placeId}
                  ref={(node) => { controls.current.place = node }}
                  type="text"
                  autoComplete="off"
                  maxLength={HISTORY_LIMITS.place}
                  value={place}
                  className={cn(CONTROL, fieldErrors.place ? 'border-error' : 'border-hairline')}
                  onChange={(event) => {
                    setPlace(event.target.value)
                    clearErrors('place')
                  }}
                />
              )}
            </Field>
          </div>

          <Field
            id={notesId}
            label="Notes"
            hint={`${notes.length}/${HISTORY_LIMITS.notes} characters`}
            error={fieldErrors.notes}
          >
            {(a11y) => (
              <textarea
                {...a11y}
                id={notesId}
                ref={(node) => { controls.current.notes = node }}
                rows={5}
                maxLength={HISTORY_LIMITS.notes}
                value={notes}
                className={cn(TEXTAREA, fieldErrors.notes ? 'border-error' : 'border-hairline')}
                onChange={(event) => {
                  setNotes(event.target.value)
                  clearErrors('notes')
                }}
              />
            )}
          </Field>

          <Field
            id={tagsId}
            label="Tags"
            hint={`Optional. Add up to ${HISTORY_LIMITS.tags} unique tags, each ${HISTORY_LIMITS.tag} characters or fewer.`}
            error={fieldErrors.tags}
            additionalDescriptionIds={[tagsCountId]}
          >
            {(a11y) => (
              <div className="min-w-0">
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
                  <input
                    {...a11y}
                    id={tagsId}
                    ref={(node) => { controls.current.tags = node }}
                    type="text"
                    autoComplete="off"
                    value={tagInput}
                    placeholder="Add a tag"
                    className={cn(
                      CONTROL,
                      'min-w-0 flex-1',
                      fieldErrors.tags ? 'border-error' : 'border-hairline',
                    )}
                    onChange={(event) => {
                      setTagInput(event.target.value)
                      clearErrors('tags')
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addTag()
                      }
                    }}
                  />
                  <PillButton
                    type="button"
                    variant="ghost"
                    className="min-h-[52px] shrink-0 self-start motion-reduce:transition-none"
                    disabled={busy}
                    aria-describedby={joinIds(
                      `${tagsId}-hint`,
                      tagsCountId,
                      fieldErrors.tags ? `${tagsId}-error` : null,
                    )}
                    onClick={addTag}
                  >
                    Add tag
                  </PillButton>
                </div>
                <p
                  id={tagsCountId}
                  aria-live="polite"
                  className="mt-1 font-body-sm text-body-sm text-on-surface-variant"
                >
                  {tags.length} of {HISTORY_LIMITS.tags} tags added.
                </p>
                {tags.length > 0 && (
                  <ul aria-label="Added tags" className="mt-3 flex min-w-0 flex-wrap gap-2">
                    {tags.map((tag, index) => (
                      <li
                        key={`${tag}-${index}`}
                        className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-tertiary-fixed pl-3 text-on-tertiary-fixed-variant"
                      >
                        <span className="min-w-0 break-words font-label-md text-label-md">
                          {tag}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Remove tag ${tag}`}
                          className="min-h-11 min-w-11 shrink-0 rounded-full px-2 font-label-md text-label-md text-on-tertiary-fixed-variant hover:bg-tertiary-fixed-dim focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60"
                          onClick={() => removeTag(index)}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Field>
        </div>
      </form>
    </CareDialog>
  )
}
