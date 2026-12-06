import {
  addCalendarDays,
  compareLocalDays,
  localDay,
  localHHMM,
  parseLocalDate,
  weekdayForLocalDate,
} from './careTime'
import type { RecordView } from './records'

export type MedicineKind = 'medicine' | 'supplement'
export type ScheduleMode = 'scheduled' | 'as_needed'
export type MedicineStatus = 'active' | 'archived'
export type MedicineLogStatus = 'taken' | 'skipped'
export type ISODate = `${number}-${number}-${number}`
export type HHMM = `${number}:${number}`

export interface MedicineData {
  name: string
  kind: MedicineKind
  scheduleMode: ScheduleMode
  times?: HHMM[]
  weekdays?: number[]
  endDate?: ISODate
  prescribingClinician?: string
  reason?: string
  note?: string
  status: MedicineStatus
}

export interface Medicine extends MedicineData {
  id: string
  /** Optional Record_Date used as the schedule start date. */
  date: ISODate | null
  clientId: string | null
  createdAt: string
  updatedAt: string
}

export interface MedicineLogData {
  medicineId: string
  scheduledTime?: HHMM
  status: MedicineLogStatus
  /** UTC ISO instant after building. */
  loggedAt: string
  note?: string
}

export interface MedicineLog extends MedicineLogData {
  id: string
  date: ISODate
  clientId: string
  createdAt: string
  updatedAt: string
}

export interface DueOccurrence {
  /** The exact Scheduled_Client_Id for this occurrence. */
  key: string
  medicineId: string
  medicineName: string
  kind: MedicineKind
  date: ISODate
  time: HHMM
  log: MedicineLog | null
  elapsed: boolean
}

export interface AdherenceSummary {
  days: 7 | 30
  elapsed: number
  taken: number
  skipped: number
  unlogged: number
  percentage: number | null
}

/** Form state for creating or editing a medicine record. */
export interface MedicineDraft extends Partial<MedicineData> {
  startDate: string | null
}

/** Form state for creating a medicine log; date belongs to the record envelope. */
export interface MedicineLogDraft extends Partial<MedicineLogData> {
  date: string
}

export type MedicineLogPatch = Partial<
  Pick<MedicineLogData, 'scheduledTime' | 'status' | 'loggedAt' | 'note'>
>

/** User-entered fields for an as-needed log. The hook supplies medicineId. */
export interface AsNeededDraft {
  date: string
  scheduledTime?: HHMM
  status: MedicineLogStatus
  loggedAt: string
  note?: string
}

export type BuildResult<T> = { data: T } | { error: string }

interface MedicineImportSourceEntry {
  /** Index in the read-only profile `medicines` array. */
  sourceIndex: number
}

/** A distinct, valid profile name that still needs explicit import configuration. */
export interface MedicineImportCandidate extends MedicineImportSourceEntry {
  name: string
  normalizedName: string
}

/** A distinct profile name already represented by an active or archived medicine. */
export interface MedicineImportMatch extends MedicineImportSourceEntry {
  name: string
  normalizedName: string
  recordId: string
  reason: 'existing_record'
}

/** A later profile entry with the same Normalized_Name as the first valid entry. */
export interface MedicineImportSkipped extends MedicineImportSourceEntry {
  name: string
  normalizedName: string
  reason: 'duplicate_profile_entry'
}

export type MedicineImportInvalidReason = 'not_text' | 'blank' | 'too_long'

export interface MedicineImportInvalid extends MedicineImportSourceEntry {
  value: unknown
  reason: MedicineImportInvalidReason
  message: string
}

export interface MedicineImportPlanningReport {
  candidates: number
  matched: number
  skipped: number
  invalid: number
}

/** Every profile entry belongs to exactly one partition; planning performs no writes. */
export interface MedicineImportPlan {
  candidates: MedicineImportCandidate[]
  matched: MedicineImportMatch[]
  skipped: MedicineImportSkipped[]
  invalid: MedicineImportInvalid[]
  report: MedicineImportPlanningReport
}

/**
 * User-supplied setup required before a candidate can become a Medicine_Record.
 * Nothing in candidate planning supplies any of these values.
 */
export interface MedicineImportConfiguration {
  kind: MedicineKind
  scheduleMode: ScheduleMode
  times?: readonly HHMM[]
  weekdays?: readonly number[]
  startDate: string | null
  endDate?: ISODate
  prescribingClinician?: string
  reason?: string
  note?: string
  status: MedicineStatus
}

/** User choices required before an import candidate can be saved. */
export interface MedicineImportSelection {
  candidate: MedicineImportCandidate
  draft: MedicineImportConfiguration
  importLegacyLogs?: boolean
}

/** Canonical, validated Record API input and its two permitted idempotency keys. */
export interface ConfiguredMedicineImport extends MedicineImportCandidate {
  date: ISODate | null
  data: MedicineData
  canonicalSetup: string
  canonicalInput: string
  clientId: string
  retryClientId: string
}

export type MedicineImportAttempt = 'primary' | 'retry'
export type MedicineImportResolution<T> =
  | { outcome: 'matched'; record: T }
  | { outcome: 'retry'; clientId: string }
  | { outcome: 'skipped'; reason: 'collision' }

export interface MedicineImportReport {
  created: number
  matched: number
  skipped: number
  notImported: number
}

/** Existing `med_log` data retained for non-destructive import planning. */
export interface LegacyMedLog {
  name: string
  time: string
  status: string
}

export interface LegacyLogConversion {
  legacyRecordId: string
  medicineId: string
  date: ISODate
  clientId: string
  data: MedicineLogData
}

export type LegacyLogRejectionReason =
  | 'invalid_name'
  | 'unmatched_name'
  | 'invalid_date'
  | 'future_date'
  | 'invalid_time'
  | 'unsupported_status'
  | 'invalid_created_at'
  | 'future_created_at'
  | 'invalid_medicine_id'
  | 'invalid_legacy_record_id'

export interface LegacyLogRejection {
  legacyRecordId: string
  reason: LegacyLogRejectionReason
}

export interface LegacyLogPlan {
  conversions: LegacyLogConversion[]
  notImported: LegacyLogRejection[]
}

export const MEDICINE_LIMITS = {
  name: 120,
  times: 12,
  weekdays: 7,
  prescribingClinician: 120,
  reason: 500,
  note: 2_000,
  logNote: 1_000,
} as const

export const PROHIBITED_MEDICINE_FIELDS = [
  'dose',
  'dosage',
  'strength',
  'amount',
  'quantity',
  'doseUnit',
  'amountUnit',
] as const

/** Fixed page notice that states Bloomly's medical-safety boundary. */
export const MEDICAL_SAFETY_NOTICE =
  'Bloomly is a personal organizer. It does not prescribe or diagnose. Follow the prescription or product label and your clinician’s advice.'

/** Fixed reminder shown before a medicine record is saved. */
export const MEDICINE_SAVE_REMINDER =
  'Follow the prescription or product label and your clinician’s advice.'

/** Fixed notice that distinguishes schedule storage from alert delivery. */
export const SCHEDULE_STORAGE_NOTICE =
  'Routine times are stored in Bloomly. When you choose this in Reminders settings, Bloomly can use them for reminders while the app is open.'

/** Fixed, identifier-free Bunny copy for successful care actions. */
export const CARE_REACTION_LINES = {
  taken: 'Your personal log is saved.',
} as const

const MEDICINE_KINDS: readonly MedicineKind[] = ['medicine', 'supplement']
const SCHEDULE_MODES: readonly ScheduleMode[] = ['scheduled', 'as_needed']
const MEDICINE_STATUSES: readonly MedicineStatus[] = ['active', 'archived']
const MEDICINE_LOG_STATUSES: readonly MedicineLogStatus[] = ['taken', 'skipped']
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOGGED_AT_FUTURE_TOLERANCE_MS = 5 * 60 * 1_000

type BuildFailure = { error: string }
type OptionalTextResult = { value?: string } | BuildFailure

const failure = (field: string, message: string): BuildFailure => ({ error: `${field} ${message}` })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)

const optionalText = (
  value: unknown,
  field: string,
  maximum: number,
  options: { trim: boolean; omitBlank: boolean },
): OptionalTextResult => {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'string') return failure(field, 'must be text')

  const text = options.trim ? value.trim() : value
  if (options.omitBlank && text.trim().length === 0) return {}
  if (text.length > maximum) return failure(field, `must be at most ${maximum} characters`)
  return { value: text }
}

const validLocalDate = (value: unknown): value is ISODate =>
  typeof value === 'string' && parseLocalDate(value) !== null

const canonicalTimes = (value: unknown): BuildResult<HHMM[]> => {
  if (!Array.isArray(value) || value.length === 0) {
    return failure('times', `must be a list of 1 to ${MEDICINE_LIMITS.times} HH:mm values`)
  }

  const unique = new Set<HHMM>()
  for (const entry of value) {
    if (typeof entry !== 'string' || !HHMM_PATTERN.test(entry)) {
      return failure('times', 'must contain only HH:mm values')
    }
    unique.add(entry as HHMM)
  }

  if (unique.size > MEDICINE_LIMITS.times) {
    return failure('times', `must contain at most ${MEDICINE_LIMITS.times} values`)
  }
  return { data: [...unique].sort() }
}

const canonicalWeekdays = (value: unknown): BuildResult<number[]> => {
  if (!Array.isArray(value) || value.length === 0) {
    return failure('weekdays', `must be a list of 1 to ${MEDICINE_LIMITS.weekdays} weekdays`)
  }

  const unique = new Set<number>()
  for (const entry of value) {
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 6) {
      return failure('weekdays', 'must contain only whole numbers from 0 through 6')
    }
    unique.add(entry)
  }

  if (unique.size > MEDICINE_LIMITS.weekdays) {
    return failure('weekdays', `must contain at most ${MEDICINE_LIMITS.weekdays} values`)
  }
  return { data: [...unique].sort((left, right) => left - right) }
}

/**
 * Validates and canonicalizes data for a `medicine` record.
 * Only documented keys are emitted, so prohibited dose fields and unknown input are discarded.
 */
export function buildMedicine(
  input: Partial<MedicineData>,
  startDate: string | null,
): BuildResult<MedicineData> {
  const draft = isRecord(input) ? input : {}

  if (typeof draft.name !== 'string') return failure('name', 'is required and must be text')
  const name = draft.name.trim()
  if (name.length === 0) return failure('name', 'is required')
  if (name.length > MEDICINE_LIMITS.name) {
    return failure('name', `must be at most ${MEDICINE_LIMITS.name} characters`)
  }

  if (!isOneOf(MEDICINE_KINDS, draft.kind)) {
    return failure('kind', 'must be medicine or supplement')
  }
  if (!isOneOf(SCHEDULE_MODES, draft.scheduleMode)) {
    return failure('scheduleMode', 'must be scheduled or as_needed')
  }

  let times: HHMM[] | undefined
  if (draft.scheduleMode === 'scheduled') {
    const result = canonicalTimes(draft.times)
    if ('error' in result) return result
    times = result.data
  }

  let weekdays: number[] | undefined
  if (draft.weekdays !== undefined && draft.weekdays !== null) {
    const result = canonicalWeekdays(draft.weekdays)
    if ('error' in result) return result
    weekdays = result.data
  }

  if (startDate !== null && !validLocalDate(startDate)) {
    return failure('date', 'must be a valid ISO date (YYYY-MM-DD)')
  }

  let endDate: ISODate | undefined
  if (draft.endDate !== undefined && draft.endDate !== null) {
    if (!validLocalDate(draft.endDate)) {
      return failure('endDate', 'must be a valid ISO date (YYYY-MM-DD)')
    }
    endDate = draft.endDate
    if (startDate !== null && compareLocalDays(endDate, startDate) < 0) {
      return failure('endDate', 'must not be before the schedule start')
    }
  }

  const clinician = optionalText(
    draft.prescribingClinician,
    'prescribingClinician',
    MEDICINE_LIMITS.prescribingClinician,
    { trim: true, omitBlank: true },
  )
  if ('error' in clinician) return clinician

  const reason = optionalText(draft.reason, 'reason', MEDICINE_LIMITS.reason, {
    trim: true,
    omitBlank: true,
  })
  if ('error' in reason) return reason

  const note = optionalText(draft.note, 'note', MEDICINE_LIMITS.note, {
    trim: false,
    omitBlank: true,
  })
  if ('error' in note) return note

  if (!isOneOf(MEDICINE_STATUSES, draft.status)) {
    return failure('status', 'must be active or archived')
  }

  const data: MedicineData = {
    name,
    kind: draft.kind,
    scheduleMode: draft.scheduleMode,
    status: draft.status,
  }
  if (times) data.times = times
  if (weekdays) data.weekdays = weekdays
  if (endDate) data.endDate = endDate
  if (clinician.value !== undefined) data.prescribingClinician = clinician.value
  if (reason.value !== undefined) data.reason = reason.value
  if (note.value !== undefined) data.note = note.value

  return { data }
}

/**
 * Validates and canonicalizes data for a `medicine_log` record.
 * The supplied `now` is both the local-day boundary and the five-minute future-instant boundary.
 */
export function buildMedicineLog(
  input: Partial<MedicineLogData>,
  date: string,
  now: Date = new Date(),
): BuildResult<MedicineLogData> {
  const draft = isRecord(input) ? input : {}

  if (!validLocalDate(date)) return failure('date', 'must be a valid ISO date (YYYY-MM-DD)')
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    return failure('loggedAt', 'cannot be checked against an invalid current time')
  }
  if (compareLocalDays(date, localDay(now)) > 0) {
    return failure('date', 'must not be in the future')
  }

  if (typeof draft.medicineId !== 'string' || !UUID_PATTERN.test(draft.medicineId)) {
    return failure('medicineId', 'must be a UUID')
  }

  let scheduledTime: HHMM | undefined
  if (draft.scheduledTime !== undefined && draft.scheduledTime !== null) {
    if (typeof draft.scheduledTime !== 'string' || !HHMM_PATTERN.test(draft.scheduledTime)) {
      return failure('scheduledTime', 'must be HH:mm')
    }
    scheduledTime = draft.scheduledTime as HHMM
  }

  if (!isOneOf(MEDICINE_LOG_STATUSES, draft.status)) {
    return failure('status', 'must be taken or skipped')
  }

  if (typeof draft.loggedAt !== 'string') {
    return failure('loggedAt', 'is required and must be an ISO instant')
  }
  const parsedLoggedAt = new Date(draft.loggedAt)
  if (Number.isNaN(parsedLoggedAt.getTime())) {
    return failure('loggedAt', 'must be an ISO instant')
  }
  if (parsedLoggedAt.getTime() > now.getTime() + LOGGED_AT_FUTURE_TOLERANCE_MS) {
    return failure('loggedAt', 'must not be more than five minutes in the future')
  }

  const note = optionalText(draft.note, 'note', MEDICINE_LIMITS.logNote, {
    trim: false,
    omitBlank: false,
  })
  if ('error' in note) return note

  const data: MedicineLogData = {
    medicineId: draft.medicineId,
    status: draft.status,
    loggedAt: parsedLoggedAt.toISOString(),
  }
  if (scheduledTime) data.scheduledTime = scheduledTime
  if (note.value !== undefined) data.note = note.value

  return { data }
}

/** Maximum client-id length shared by scheduled and as-needed medicine logs. */
const MEDICINE_LOG_CLIENT_ID_LIMIT = 96 as const

const checkedMedicineLogClientId = (clientId: string): string => {
  if (clientId.length > MEDICINE_LOG_CLIENT_ID_LIMIT) {
    throw new RangeError(
      `Medicine log clientId must be at most ${MEDICINE_LOG_CLIENT_ID_LIMIT} characters`,
    )
  }
  return clientId
}

const requireUuid = (value: string, field: string): void => {
  if (!UUID_PATTERN.test(value)) throw new RangeError(`${field} must be a UUID`)
}

/** Exact idempotency key for one scheduled medicine/date/time tuple. */
export function scheduledClientId(medicineId: string, date: ISODate, time: HHMM): string {
  const clientId = checkedMedicineLogClientId(`medicine-log:${medicineId}:${date}:${time}`)
  requireUuid(medicineId, 'medicineId')
  if (!validLocalDate(date)) throw new RangeError('date must be a valid ISO date (YYYY-MM-DD)')
  if (!HHMM_PATTERN.test(time)) throw new RangeError('time must be HH:mm')
  return clientId
}

/** Exact unique idempotency key for one as-needed entry. */
export function asNeededClientId(
  medicineId: string,
  id: string = crypto.randomUUID(),
): string {
  const clientId = checkedMedicineLogClientId(`medicine-log:${medicineId}:as-needed:${id}`)
  requireUuid(medicineId, 'medicineId')
  requireUuid(id, 'as-needed id')
  return clientId
}

/** Seven Local_Days including today. */
export const UPCOMING_WINDOW_DAYS = 7 as const

export interface MedicineDateWindow {
  from: ISODate
  to: ISODate
}

/**
 * Returns every Local_Day in the inclusive range without converting a day to a local epoch instant.
 * An inverted range contains no dates.
 */
export function inclusiveLocalDates(from: ISODate, to: ISODate): readonly ISODate[] {
  if (compareLocalDays(from, to) > 0) return []

  const dates: ISODate[] = []
  let current = from
  while (true) {
    dates.push(current)
    if (current === to) return dates
    current = addCalendarDays(current, 1) as ISODate
  }
}

/** Returns the Local_Day weekday, where Sunday is 0 and Saturday is 6. */
export function medicineWeekday(date: ISODate): number {
  return weekdayForLocalDate(date)
}

/** Tests the inclusive optional Record_Date and endDate schedule bounds. */
export function isWithinScheduleBounds(
  date: ISODate,
  startDate: ISODate | null,
  endDate?: ISODate,
): boolean {
  if (!validLocalDate(date)) throw new RangeError('Invalid medicine date')
  if (startDate !== null && compareLocalDays(date, startDate) < 0) return false
  if (endDate !== undefined && compareLocalDays(date, endDate) > 0) return false
  return true
}

/** Returns today's seven-day Upcoming_Window using local calendar-day arithmetic. */
export function upcomingWindowBounds(now: Date = new Date()): MedicineDateWindow {
  const from = localDay(now) as ISODate
  return {
    from,
    to: addCalendarDays(from, UPCOMING_WINDOW_DAYS - 1) as ISODate,
  }
}

const normalizeMedicineNameForSort = normalizeName

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

/**
 * Expands active scheduled medicines into clock-independent due occurrences.
 * Callers calculate `elapsed` against their own current time with `isElapsed`.
 */
export function expandSchedule(
  medicines: readonly Medicine[],
  from: ISODate,
  to: ISODate,
): DueOccurrence[] {
  const dates = inclusiveLocalDates(from, to)
  if (dates.length === 0) return []

  const occurrences: DueOccurrence[] = []

  for (const medicine of medicines) {
    if (medicine.status !== 'active' || medicine.scheduleMode !== 'scheduled') continue

    const times = [...new Set(medicine.times ?? [])].sort(compareText)
    if (times.length === 0) continue

    const weekdays = medicine.weekdays === undefined ? null : new Set(medicine.weekdays)
    for (const date of dates) {
      if (!isWithinScheduleBounds(date, medicine.date, medicine.endDate)) continue
      if (weekdays !== null && !weekdays.has(medicineWeekday(date))) continue

      for (const time of times) {
        occurrences.push({
          key: scheduledClientId(medicine.id, date, time),
          medicineId: medicine.id,
          medicineName: medicine.name,
          kind: medicine.kind,
          date,
          time,
          log: null,
          elapsed: false,
        })
      }
    }
  }

  occurrences.sort((left, right) =>
    compareText(left.date, right.date) ||
    compareText(left.time, right.time) ||
    compareText(
      normalizeMedicineNameForSort(left.medicineName),
      normalizeMedicineNameForSort(right.medicineName),
    ) ||
    compareText(left.medicineId, right.medicineId),
  )

  const seen = new Set<string>()
  return occurrences.filter((occurrence) => {
    if (seen.has(occurrence.key)) return false
    seen.add(occurrence.key)
    return true
  })
}

/**
 * Compares a routine time with the current local wall clock.
 * The stored HH:mm is never converted to an instant, preserving DST transition behavior.
 */
export function isElapsed(date: ISODate, time: HHMM, now: Date): boolean {
  if (!HHMM_PATTERN.test(time)) throw new RangeError('Invalid medicine time')

  const dayComparison = compareLocalDays(date, localDay(now))
  if (dayComparison < 0) return true
  if (dayComparison > 0) return false
  return time <= localHHMM(now)
}

const compareMedicineLogsNewestFirst = (left: MedicineLog, right: MedicineLog): number =>
  compareText(right.loggedAt, left.loggedAt) ||
  compareText(right.updatedAt, left.updatedAt) ||
  compareText(right.createdAt, left.createdAt) ||
  compareText(left.id, right.id)

/**
 * Attaches the newest persisted scheduled log for each exact occurrence tuple and client key.
 * As-needed or inconsistent keys never attach, and every returned occurrence is a new object.
 */
export function attachLogs(
  due: readonly DueOccurrence[],
  logs: readonly MedicineLog[],
): DueOccurrence[] {
  const latestByScheduledKey = new Map<string, MedicineLog>()

  for (const log of logs) {
    if (log.scheduledTime === undefined) continue
    const tupleKey = `medicine-log:${log.medicineId}:${log.date}:${log.scheduledTime}`
    if (log.clientId !== tupleKey) continue

    const current = latestByScheduledKey.get(tupleKey)
    if (current === undefined || compareMedicineLogsNewestFirst(log, current) < 0) {
      latestByScheduledKey.set(tupleKey, log)
    }
  }

  return due.map((occurrence) => {
    const tupleKey = `medicine-log:${occurrence.medicineId}:${occurrence.date}:${occurrence.time}`
    const log = occurrence.key === tupleKey
      ? latestByScheduledKey.get(tupleKey) ?? null
      : null
    return { ...occurrence, log }
  })
}

/**
 * Returns factual counts for elapsed scheduled occurrences in the selected local-calendar period.
 * As-needed medicines and logs cannot enter the generated occurrence denominator.
 */
export function adherenceSummary(
  medicines: readonly Medicine[],
  logs: readonly MedicineLog[],
  now: Date,
  days: 7 | 30,
): AdherenceSummary {
  const to = localDay(now) as ISODate
  const from = addCalendarDays(to, 1 - days) as ISODate
  const elapsedOccurrences = attachLogs(
    expandSchedule(medicines, from, to).filter((occurrence) =>
      isElapsed(occurrence.date, occurrence.time, now),
    ),
    logs,
  )

  let taken = 0
  let skipped = 0
  let unlogged = 0

  for (const occurrence of elapsedOccurrences) {
    if (occurrence.log?.status === 'taken') taken += 1
    else if (occurrence.log?.status === 'skipped') skipped += 1
    else unlogged += 1
  }

  const elapsed = taken + skipped + unlogged
  const percentage = elapsed < 3
    ? null
    : Math.min(100, Math.max(0, Math.round((taken / elapsed) * 100)))

  return { days, elapsed, taken, skipped, unlogged, percentage }
}

/**
 * Groups every log by Record_Date, with newest dates first. Logs within a day are ordered by
 * loggedAt, updatedAt, and createdAt descending, then persisted id ascending for stable ties.
 */
export function groupMedicineHistory(
  logs: readonly MedicineLog[],
): ReadonlyMap<ISODate, readonly MedicineLog[]> {
  const ordered = [...logs].sort((left, right) =>
    compareText(right.date, left.date) || compareMedicineLogsNewestFirst(left, right),
  )
  const groups = new Map<ISODate, MedicineLog[]>()

  for (const log of ordered) {
    const group = groups.get(log.date)
    if (group) group.push(log)
    else groups.set(log.date, [log])
  }

  return groups
}

/** Maximum length retained for deterministic profile-medicine import client ids. */
export const MEDICINE_IMPORT_CLIENT_ID_LIMIT = 64 as const

/** Normalized_Name: trim, collapse internal whitespace, then JavaScript lowercase. */
export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Dependency-free 32-bit FNV-1a over UTF-8, rendered as eight lowercase hex digits. */
export function fnv1a32(value: string): string {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(value)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

const checkedMedicineImportClientId = (clientId: string): string => {
  if (clientId.length > MEDICINE_IMPORT_CLIENT_ID_LIMIT) {
    throw new RangeError(
      `Medicine import clientId must be at most ${MEDICINE_IMPORT_CLIENT_ID_LIMIT} characters`,
    )
  }
  return clientId
}

/** Builds the bounded primary key from Normalized_Name and canonical user setup. */
export function medicineImportClientId(name: string, canonicalSetup: string): string {
  return checkedMedicineImportClientId(
    `care-mi:${fnv1a32(normalizeName(name))}:${fnv1a32(canonicalSetup)}`,
  )
}

/** Appends the one allowed deterministic collision suffix and enforces the import bound. */
export function medicineImportRetryClientId(
  primaryClientId: string,
  canonicalInput: string,
): string {
  return checkedMedicineImportClientId(
    `${primaryClientId}:${fnv1a32(`retry\0${canonicalInput}`)}`,
  )
}

const existingMedicineMatches = (
  existing: readonly Medicine[],
): ReadonlyMap<string, Medicine> => {
  const matches = new Map<string, Medicine>()
  for (const medicine of existing) {
    if (typeof medicine.name !== 'string') continue
    const normalizedName = normalizeName(medicine.name)
    if (normalizedName && !matches.has(normalizedName)) {
      matches.set(normalizedName, medicine)
    }
  }
  return matches
}

/**
 * Partitions profile medicine entries without modifying the profile array or existing records.
 * The first valid display spelling wins; active and archived records both suppress a candidate.
 */
export function partitionMedicineImport(
  profileNames: readonly unknown[],
  existing: readonly Medicine[],
): MedicineImportPlan {
  const candidates: MedicineImportCandidate[] = []
  const matched: MedicineImportMatch[] = []
  const skipped: MedicineImportSkipped[] = []
  const invalid: MedicineImportInvalid[] = []
  const seenProfileNames = new Set<string>()
  const existingMatches = existingMedicineMatches(existing)

  for (let sourceIndex = 0; sourceIndex < profileNames.length; sourceIndex += 1) {
    const value: unknown = profileNames[sourceIndex]
    const source = { sourceIndex }

    if (typeof value !== 'string') {
      invalid.push({
        ...source,
        value,
        reason: 'not_text',
        message: `medicines[${sourceIndex}] must be text`,
      })
      continue
    }

    const name = value.trim()
    if (!name) {
      invalid.push({
        ...source,
        value,
        reason: 'blank',
        message: `medicines[${sourceIndex}] must not be blank`,
      })
      continue
    }
    if (name.length > MEDICINE_LIMITS.name) {
      invalid.push({
        ...source,
        value,
        reason: 'too_long',
        message: `medicines[${sourceIndex}] must be at most ${MEDICINE_LIMITS.name} characters`,
      })
      continue
    }

    const normalizedName = normalizeName(name)
    if (seenProfileNames.has(normalizedName)) {
      skipped.push({
        ...source,
        name,
        normalizedName,
        reason: 'duplicate_profile_entry',
      })
      continue
    }
    seenProfileNames.add(normalizedName)

    const existingMedicine = existingMatches.get(normalizedName)
    if (existingMedicine) {
      matched.push({
        ...source,
        name,
        normalizedName,
        recordId: existingMedicine.id,
        reason: 'existing_record',
      })
      continue
    }

    candidates.push({ ...source, name, normalizedName })
  }

  return {
    candidates,
    matched,
    skipped,
    invalid,
    report: {
      candidates: candidates.length,
      matched: matched.length,
      skipped: skipped.length,
      invalid: invalid.length,
    },
  }
}

/** Designed core candidate projection for callers that do not need source-entry diagnostics. */
export function planMedicineImport(
  profileNames: readonly unknown[],
  existing: readonly Medicine[],
): MedicineImportCandidate[] {
  return partitionMedicineImport(profileNames, existing).candidates
}

/** Canonical setup excludes the profile name, whose normalized hash is already in the primary id. */
export function canonicalMedicineImportSetup(
  data: MedicineData,
  date: ISODate | null,
): string {
  const setup: Record<string, unknown> = {
    kind: data.kind,
    scheduleMode: data.scheduleMode,
    status: data.status,
  }
  if (data.times !== undefined) setup.times = [...data.times]
  if (data.weekdays !== undefined) setup.weekdays = [...data.weekdays]
  if (data.endDate !== undefined) setup.endDate = data.endDate
  if (data.prescribingClinician !== undefined) {
    setup.prescribingClinician = data.prescribingClinician
  }
  if (data.reason !== undefined) setup.reason = data.reason
  if (data.note !== undefined) setup.note = data.note
  return JSON.stringify({ date, data: setup })
}

/** Canonical full create input used only to derive the deterministic retry suffix. */
export function canonicalMedicineImportInput(
  data: MedicineData,
  date: ISODate | null,
): string {
  return JSON.stringify({ type: 'medicine', date, data })
}

const copiedImportDraft = (
  candidate: MedicineImportCandidate,
  configuration: MedicineImportConfiguration,
): Partial<MedicineData> => {
  const raw = configuration as unknown as Record<string, unknown>
  const draft: Record<string, unknown> = {
    name: candidate.name,
    kind: raw.kind,
    scheduleMode: raw.scheduleMode,
    status: raw.status,
  }

  const optionalFields = [
    'times',
    'weekdays',
    'endDate',
    'prescribingClinician',
    'reason',
    'note',
  ] as const
  for (const field of optionalFields) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) continue
    const value = raw[field]
    draft[field] = Array.isArray(value) ? [...value] : value
  }

  return draft as Partial<MedicineData>
}

/**
 * Maps one candidate plus explicit user setup to validated Record API input and stable keys.
 * No configuration value is defaulted, and source/configuration objects remain unchanged.
 */
export function configureMedicineImport(
  candidate: MedicineImportCandidate,
  configuration: MedicineImportConfiguration,
): BuildResult<ConfiguredMedicineImport> {
  if (!isRecord(candidate) || typeof candidate.name !== 'string') {
    return failure('candidate', 'must contain a profile medicine name')
  }
  const normalizedName = normalizeName(candidate.name)
  if (!normalizedName || normalizedName !== candidate.normalizedName) {
    return failure('candidate', 'must contain its exact Normalized_Name')
  }
  if (!isRecord(configuration)) return failure('configuration', 'is required')

  const rawConfiguration = configuration as unknown as Record<string, unknown>
  const startDate = rawConfiguration.startDate
  const built = buildMedicine(
    copiedImportDraft(candidate, configuration),
    startDate as string | null,
  )
  if ('error' in built) return built

  const date = startDate as ISODate | null
  const canonicalSetup = canonicalMedicineImportSetup(built.data, date)
  const canonicalInput = canonicalMedicineImportInput(built.data, date)
  const clientId = medicineImportClientId(normalizedName, canonicalSetup)
  const retryClientId = medicineImportRetryClientId(clientId, canonicalInput)

  return {
    data: {
      sourceIndex: candidate.sourceIndex,
      name: candidate.name,
      normalizedName,
      date,
      data: built.data,
      canonicalSetup,
      canonicalInput,
      clientId,
      retryClientId,
    },
  }
}

/** Convenience mapper for the selection shape consumed by the import hook. */
export function buildMedicineImport(
  selection: MedicineImportSelection,
): BuildResult<ConfiguredMedicineImport> {
  if (!isRecord(selection)) return failure('selection', 'is required')
  return configureMedicineImport(
    selection.candidate as MedicineImportCandidate,
    selection.draft as MedicineImportConfiguration,
  )
}

/** Verifies the record type and Normalized_Name before accepting an idempotent response. */
export function medicineImportResponseMatches(
  candidate: Pick<MedicineImportCandidate, 'normalizedName'>,
  response: unknown,
): boolean {
  const record = isRecord(response) ? response : null
  if (record?.type !== 'medicine') return false
  const data = isRecord(record.data) ? record.data : null
  return typeof data?.name === 'string' &&
    normalizeName(data.name) === candidate.normalizedName
}

/**
 * Resolves one create response without exposing an update action. A primary mismatch gets exactly
 * one deterministic retry; a retry mismatch is a terminal collision skip.
 */
export function resolveMedicineImportResponse<T>(
  configured: ConfiguredMedicineImport,
  response: T,
  attempt: MedicineImportAttempt,
): MedicineImportResolution<T> {
  if (medicineImportResponseMatches(configured, response)) {
    return { outcome: 'matched', record: response }
  }
  if (attempt === 'primary') {
    return { outcome: 'retry', clientId: configured.retryClientId }
  }
  return { outcome: 'skipped', reason: 'collision' }
}

/**
 * Plans non-destructive conversion of legacy `med_log` records.
 *
 * Historical rows are checked only against the legacy fact contract. A scheduled medicine's
 * current times, weekdays, status, and date bounds do not invalidate an otherwise eligible row.
 */
export function planLegacyLogs(
  legacy: readonly RecordView<LegacyMedLog>[],
  medicines: readonly Medicine[],
  now: Date,
): LegacyLogPlan {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError('now must be a valid Date')
  }

  const conversions: LegacyLogConversion[] = []
  const notImported: LegacyLogRejection[] = []
  const medicineMatches = existingMedicineMatches(medicines)
  const today = localDay(now)
  const latestCreatedAt = now.getTime() + LOGGED_AT_FUTURE_TOLERANCE_MS

  const reject = (legacyRecordId: string, reason: LegacyLogRejectionReason): void => {
    notImported.push({ legacyRecordId, reason })
  }

  for (const record of legacy) {
    const data = isRecord(record.data) ? record.data : null
    if (typeof data?.name !== 'string' || normalizeName(data.name).length === 0) {
      reject(record.id, 'invalid_name')
      continue
    }

    const medicine = medicineMatches.get(normalizeName(data.name))
    if (!medicine) {
      reject(record.id, 'unmatched_name')
      continue
    }

    if (!validLocalDate(record.date)) {
      reject(record.id, 'invalid_date')
      continue
    }
    if (compareLocalDays(record.date, today) > 0) {
      reject(record.id, 'future_date')
      continue
    }

    if (typeof data.time !== 'string' || !HHMM_PATTERN.test(data.time)) {
      reject(record.id, 'invalid_time')
      continue
    }
    const scheduledTime = data.time as HHMM

    if (!isOneOf(MEDICINE_LOG_STATUSES, data.status)) {
      reject(record.id, 'unsupported_status')
      continue
    }

    if (typeof record.createdAt !== 'string') {
      reject(record.id, 'invalid_created_at')
      continue
    }
    const createdAt = new Date(record.createdAt)
    if (Number.isNaN(createdAt.getTime())) {
      reject(record.id, 'invalid_created_at')
      continue
    }
    if (createdAt.getTime() > latestCreatedAt) {
      reject(record.id, 'future_created_at')
      continue
    }

    if (typeof medicine.id !== 'string' || !UUID_PATTERN.test(medicine.id)) {
      reject(record.id, 'invalid_medicine_id')
      continue
    }

    let clientId: string
    if (medicine.scheduleMode === 'scheduled') {
      clientId = scheduledClientId(medicine.id, record.date, scheduledTime)
    } else {
      if (!UUID_PATTERN.test(record.id)) {
        reject(record.id, 'invalid_legacy_record_id')
        continue
      }
      clientId = asNeededClientId(medicine.id, record.id)
    }

    conversions.push({
      legacyRecordId: record.id,
      medicineId: medicine.id,
      date: record.date,
      clientId,
      data: {
        medicineId: medicine.id,
        scheduledTime,
        status: data.status,
        loggedAt: createdAt.toISOString(),
      },
    })
  }

  return { conversions, notImported }
}