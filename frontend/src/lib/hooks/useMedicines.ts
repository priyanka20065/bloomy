import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOptionalProfile, useOptionalProfilePatch } from '../auth'
import { useBunnyBus } from '../bunny/reactionBus'
import {
  addCalendarDays,
  compareLocalDays,
  localDay,
  localHHMM,
  parseLocalDate,
} from '../careTime'
import {
  adherenceSummary,
  asNeededClientId,
  attachLogs,
  buildMedicine,
  buildMedicineLog,
  CARE_REACTION_LINES,
  configureMedicineImport,
  expandSchedule,
  groupMedicineHistory,
  isElapsed,
  normalizeName,
  partitionMedicineImport,
  planLegacyLogs,
  resolveMedicineImportResponse,
  scheduledClientId,
  upcomingWindowBounds,
  type AdherenceSummary,
  type AsNeededDraft,
  type ConfiguredMedicineImport,
  type DueOccurrence,
  type ISODate,
  type LegacyLogConversion,
  type LegacyMedLog,
  type Medicine,
  type MedicineData,
  type MedicineDraft,
  type MedicineImportPlan,
  type MedicineImportReport,
  type MedicineImportResolution,
  type MedicineImportSelection,
  type MedicineLog,
  type MedicineLogData,
  type MedicineLogPatch,
  type MedicineLogStatus,
} from '../medicines'
import { newClientId, records, type RecordView } from '../records'

export const MEDICINES_LOAD_ERROR = 'We could not load your medicines. Try again.'
export const MEDICINE_LOGS_LOAD_ERROR = 'We could not load your medicine history. Try again.'
export const MEDICINE_LOG_WINDOW_DAYS = 30 as const
export const MEDICINE_ROLLOVER_GUARD_MS = 60_000 as const

export const MEDICINE_ACTION_ERRORS = Object.freeze({
  create: 'We could not add this medicine. Your draft is still here. Try again.',
  update: 'We could not save this medicine. Your draft is still here. Try again.',
  archive: 'We could not archive this medicine. Try again.',
  restore: 'We could not restore this medicine. Try again.',
  remove: 'We could not confirm that this medicine and its logs were deleted. Try again.',
})

export const MEDICINE_LOG_ACTION_ERRORS = Object.freeze({
  mark: 'We could not save this medicine log. Your previous log is unchanged. Try again.',
  editLog: 'We could not save these medicine log changes. Your previous log is unchanged. Try again.',
  undo: 'We could not undo this medicine log. Your previous log is unchanged. Try again.',
  future: 'Future routine times cannot be logged.',
  logAsNeeded: 'We could not save this as-needed entry. Your entry is still here. Try again.',
  asNeededFuture: 'As-needed entries cannot be logged for a future date.',
  asNeededUnavailable: 'As-needed entries can be logged only for active as-needed medicines.',
})

export const STRUCTURED_MEDICINES_MODE_ERROR =
  'Your medicine was saved, but we could not finish updating medicine setup. Try again.'

export const MEDICINE_IMPORT_ERRORS = Object.freeze({
  failed:
    'We could not finish importing your medicines. Completed entries are kept. Try again to continue.',
  outdated:
    'These import choices no longer match your saved medicine names. Review them and try again.',
  notReady: 'Your saved medicines must load before an import can start. Try again after they load.',
})

export type MedicineAction =
  | 'create'
  | 'update'
  | 'archive'
  | 'restore'
  | 'remove'
  | 'mark'
  | 'editLog'
  | 'undo'
  | 'logAsNeeded'
  | 'import'

/**
 * Cumulative counts for one explicit Medicine_Import action, including any retries of it.
 *
 * The four designed counts partition the profile `medicines` entries, and `notImported` also counts
 * every legacy `med_log` row read for conversion that is not converted:
 * - `created`: selected candidates saved as Medicine_Records by this import;
 * - `matched`: entries already represented by an active or archived Medicine_Record;
 * - `skipped`: later duplicate entries, candidates the user did not select, and key collisions;
 * - `notImported`: invalid profile entries plus legacy rows that cannot be converted.
 */
export interface MedicineImportExecutionReport extends MedicineImportReport {
  /** Legacy rows now represented by a Medicine_Log that has their deterministic client id. */
  convertedLogs: number
  /** Known entries still safe to retry. Zero means the import finished. */
  incomplete: number
}

/** Retry inputs stay in memory and retain deterministic identifiers for idempotent writes. */
export type MedicineRetryState =
  | { action: 'create'; draft: MedicineDraft; clientId: string }
  | { action: 'update'; medicine: Medicine; draft: MedicineDraft }
  | { action: 'archive' | 'restore'; medicine: Medicine }
  | { action: 'remove'; medicine: Medicine }
  | { action: 'mark'; occurrence: DueOccurrence; status: MedicineLogStatus }
  | { action: 'editLog'; log: MedicineLog; patch: MedicineLogPatch }
  | { action: 'undo'; log: MedicineLog }
  /** A retry reuses this entry's As_Needed_Client_Id, so a lost success cannot duplicate it. */
  | { action: 'logAsNeeded'; medicine: Medicine; draft: AsNeededDraft; clientId: string }
  /** A retry resumes the failed entry and the entries after it; completed entries never repeat. */
  | { action: 'import' }

export interface MedicineLogRange {
  from: ISODate
  to: ISODate
}

export interface MedicineSummaries {
  seven: AdherenceSummary
  thirty: AdherenceSummary
}

/** Read-only loading, history paging, and Local_Day rollover foundation. */
export interface UseMedicinesResult {
  /** Every valid, server-confirmed Medicine_Record. */
  medicines: Medicine[]
  /** Explicit alias for consumers that label the complete collection separately. */
  allMedicines: Medicine[]
  /** Valid, server-confirmed logs merged across every loaded range. */
  logs: MedicineLog[]

  active: Medicine[]
  archived: Medicine[]
  today: DueOccurrence[]
  /** Seven Local_Days including today. */
  upcoming: DueOccurrence[]
  history: ReadonlyMap<ISODate, readonly MedicineLog[]>
  summaries: MedicineSummaries

  /** True while either independently retryable list is loading. */
  loading: boolean
  medicinesLoading: boolean
  logsLoading: boolean
  /**
   * First safe resource error for page-level rendering. Only a later list request clears a list
   * error; a successful write never does, so the retry control stays until the list reloads.
   */
  error: string | null
  medicinesError: string | null
  logsError: string | null
  /** True only after both requests settle successfully with no confirmed rows. */
  empty: boolean

  /** Effective page mode is structured as soon as a saved medicine exists. */
  structuredMode: boolean
  structuredModeSaving: boolean
  structuredModeError: string | null
  /** Retries only the monotonic `true` profile patch; it never repeats a record write. */
  retryStructuredMode(): Promise<boolean>

  /** One medicine write runs at a time and failures retain caller-owned values in memory. */
  actionLoading: boolean
  action: MedicineAction | null
  actionError: string | null
  failedDraft: MedicineDraft | null
  retryState: MedicineRetryState | null
  clearActionError(): void
  retryAction(): Promise<boolean>

  create(draft: MedicineDraft): Promise<Medicine | null>
  update(medicine: Medicine, draft: MedicineDraft): Promise<Medicine | null>
  archive(medicine: Medicine): Promise<boolean>
  restore(medicine: Medicine): Promise<boolean>
  /**
   * Deletes a medicine; the backend deletes every associated log in the same transaction.
   * Call only after the user confirms a prompt that discloses the log deletion. Local state
   * changes only after an exact 204, and the hook never calls this on its own.
   */
  remove(medicine: Medicine): Promise<boolean>

  /** Creates by Scheduled_Client_Id or updates the current server-confirmed occurrence log. */
  mark(
    occurrence: DueOccurrence,
    status: MedicineLogStatus,
  ): Promise<MedicineLog | null>
  /** Updates one existing scheduled log by record id; its occurrence identity stays unchanged. */
  editLog(log: MedicineLog, patch: MedicineLogPatch): Promise<MedicineLog | null>
  /** Deletes one existing scheduled log and restores its occurrence to the unmarked state. */
  undo(log: MedicineLog): Promise<boolean>
  /**
   * Creates one new entry for an active as-needed medicine with a fresh As_Needed_Client_Id,
   * so several same-day entries remain distinct. `scheduledTime` is optional.
   */
  logAsNeeded(medicine: Medicine, draft: AsNeededDraft): Promise<MedicineLog | null>

  /**
   * Read-only partition of the profile `medicines` names against every saved active or archived
   * Medicine_Record. The page offers Medicine_Import while `candidates` is not empty.
   */
  importPlan: MedicineImportPlan
  /**
   * Cumulative counts for the running or last import, updated after every entry. Null again once a
   * different action begins or fails, or a new import is rejected before any request.
   */
  importReport: MedicineImportExecutionReport | null
  /**
   * Creates the selected, user-configured candidates one at a time, then converts eligible legacy
   * `med_log` rows for selections with `importLegacyLogs`. Profile arrays and legacy rows are only
   * read. A failed request keeps completed entries and leaves the rest for `retryAction`.
   * Resolves `null` when nothing was attempted, with the reason in `actionError`.
   */
  importLegacy(
    selections: readonly MedicineImportSelection[],
  ): Promise<MedicineImportExecutionReport | null>

  /** Loads and merges a non-future history range without discarding earlier pages. */
  loadHistory(from: ISODate, to: ISODate): Promise<void>
  /** Reloads both current lists in parallel. */
  reload(): Promise<void>
  reloadMedicines(): Promise<void>
  reloadLogs(): Promise<void>
}

interface ResourceState<T> {
  items: T[]
  loading: boolean
  error: string | null
}

type UnknownObject = Record<string, unknown>

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isObject = (value: unknown): value is UnknownObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_PATTERN.test(value)

const normalizedInstant = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.trim().length === 0) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
}

const canUseClientId = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'

const shouldReplace = <T extends { updatedAt: string; createdAt: string }>(
  current: T | undefined,
  candidate: T,
): boolean => current === undefined
  || candidate.updatedAt > current.updatedAt
  || (candidate.updatedAt === current.updatedAt && candidate.createdAt > current.createdAt)

/** Reconciles duplicate server rows by id without trusting response order. */
const reconcileNewestById = <T extends { id: string; updatedAt: string; createdAt: string }>(
  items: readonly T[],
): T[] => {
  const byId = new Map<string, T>()
  for (const item of items) {
    const current = byId.get(item.id)
    if (shouldReplace(current, item)) byId.set(item.id, item)
  }
  return [...byId.values()]
}

const flattenMedicines = (response: unknown): Medicine[] => {
  if (!Array.isArray(response)) throw new TypeError('medicine list must be an array')

  const parsed: Medicine[] = []
  for (const row of response) {
    if (!isObject(row) || row.type !== 'medicine' || !isUuid(row.id)) continue
    if (!canUseClientId(row.clientId) || !isObject(row.data)) continue

    const createdAt = normalizedInstant(row.createdAt)
    const updatedAt = normalizedInstant(row.updatedAt)
    if (!createdAt || !updatedAt) continue

    const date = row.date === null || typeof row.date === 'string' ? row.date : undefined
    if (date === undefined) continue

    const built = buildMedicine(row.data as Partial<MedicineData>, date)
    if ('error' in built) continue

    parsed.push({
      ...built.data,
      id: row.id,
      date: date as ISODate | null,
      clientId: row.clientId,
      createdAt,
      updatedAt,
    })
  }

  return reconcileNewestById(parsed)
}

const parseSavedMedicine = (response: unknown): Medicine => {
  const parsed = flattenMedicines([response])
  if (parsed.length !== 1) throw new TypeError('medicine response was invalid')
  return parsed[0]
}

const cloneMedicineDraft = (draft: MedicineDraft): MedicineDraft => ({
  ...draft,
  ...(draft.times === undefined ? {} : { times: [...draft.times] }),
  ...(draft.weekdays === undefined ? {} : { weekdays: [...draft.weekdays] }),
})

const cloneMedicine = (medicine: Medicine): Medicine => ({
  ...medicine,
  ...(medicine.times === undefined ? {} : { times: [...medicine.times] }),
  ...(medicine.weekdays === undefined ? {} : { weekdays: [...medicine.weekdays] }),
})

const dataFromMedicine = (medicine: Medicine): MedicineData => ({
  name: medicine.name,
  kind: medicine.kind,
  scheduleMode: medicine.scheduleMode,
  status: medicine.status,
  ...(medicine.times === undefined ? {} : { times: [...medicine.times] }),
  ...(medicine.weekdays === undefined ? {} : { weekdays: [...medicine.weekdays] }),
  ...(medicine.endDate === undefined ? {} : { endDate: medicine.endDate }),
  ...(medicine.prescribingClinician === undefined
    ? {}
    : { prescribingClinician: medicine.prescribingClinician }),
  ...(medicine.reason === undefined ? {} : { reason: medicine.reason }),
  ...(medicine.note === undefined ? {} : { note: medicine.note }),
})

const reconcileSavedMedicine = (
  items: readonly Medicine[],
  saved: Medicine,
  replacedId?: string,
): Medicine[] => [
  ...items.filter((item) =>
    item.id !== saved.id &&
    item.id !== replacedId &&
    (saved.clientId === null || item.clientId !== saved.clientId)),
  saved,
]

const flattenMedicineLogs = (
  response: unknown,
  range: MedicineLogRange,
  now: Date,
): MedicineLog[] => {
  if (!Array.isArray(response)) throw new TypeError('medicine_log list must be an array')

  const parsed: MedicineLog[] = []
  for (const row of response) {
    if (!isObject(row) || row.type !== 'medicine_log' || !isUuid(row.id)) continue
    if (typeof row.clientId !== 'string' || row.clientId.length === 0 || !isObject(row.data)) {
      continue
    }
    if (typeof row.date !== 'string' || parseLocalDate(row.date) === null) continue
    if (compareLocalDays(row.date, range.from) < 0 || compareLocalDays(row.date, range.to) > 0) {
      continue
    }

    const createdAt = normalizedInstant(row.createdAt)
    const updatedAt = normalizedInstant(row.updatedAt)
    if (!createdAt || !updatedAt) continue

    const built = buildMedicineLog(row.data as Partial<MedicineLogData>, row.date, now)
    if ('error' in built) continue

    parsed.push({
      ...built.data,
      id: row.id,
      date: row.date as ISODate,
      clientId: row.clientId,
      createdAt,
      updatedAt,
    })
  }

  return reconcileNewestById(parsed)
}

const parseSavedMedicineLog = (
  response: unknown,
  date: ISODate,
  now: Date,
): MedicineLog => {
  const parsed = flattenMedicineLogs([response], { from: date, to: date }, now)
  if (parsed.length !== 1) throw new TypeError('medicine_log response was invalid')
  return parsed[0]
}

const cloneMedicineLog = (log: MedicineLog): MedicineLog => ({ ...log })

const cloneOccurrence = (occurrence: DueOccurrence): DueOccurrence => ({
  ...occurrence,
  log: occurrence.log === null ? null : cloneMedicineLog(occurrence.log),
})

const cloneMedicineLogPatch = (patch: MedicineLogPatch): MedicineLogPatch => ({ ...patch })

const cloneAsNeededDraft = (draft: AsNeededDraft): AsNeededDraft => ({ ...draft })

const sameLogData = (log: MedicineLog, data: MedicineLogData): boolean =>
  log.medicineId === data.medicineId
  && log.scheduledTime === data.scheduledTime
  && log.status === data.status
  && log.loggedAt === data.loggedAt
  && log.note === data.note

const scheduledKeyForLog = (log: MedicineLog): string | null => {
  if (log.scheduledTime === undefined) return null
  try {
    return scheduledClientId(log.medicineId, log.date, log.scheduledTime)
  } catch {
    return null
  }
}

const reconcileSavedMedicineLog = (
  items: readonly MedicineLog[],
  saved: MedicineLog,
): MedicineLog[] => [
  saved,
  ...items.filter((item) => item.id !== saved.id && item.clientId !== saved.clientId),
]

const rollingLogRange = (now: Date): MedicineLogRange => {
  const to = localDay(now) as ISODate
  return {
    from: addCalendarDays(to, 1 - MEDICINE_LOG_WINDOW_DAYS) as ISODate,
    to,
  }
}

const historyLogRange = (
  from: ISODate,
  to: ISODate,
  now: Date,
): MedicineLogRange | null => {
  if (parseLocalDate(from) === null || parseLocalDate(to) === null) {
    throw new RangeError('Medicine history range must use ISO dates')
  }
  if (compareLocalDays(from, to) > 0) {
    throw new RangeError('Medicine history range must start on or before its end')
  }

  const today = localDay(now) as ISODate
  if (compareLocalDays(from, today) > 0) return null
  return {
    from,
    to: compareLocalDays(to, today) > 0 ? today : to,
  }
}

const millisecondsUntilNextLocalMidnight = (now: Date): number => {
  const nextMidnight = new Date(now.getTime())
  nextMidnight.setDate(nextMidnight.getDate() + 1)
  nextMidnight.setHours(0, 0, 0, 0)
  return Math.max(1, nextMidnight.getTime() - now.getTime())
}

const mergeMedicineLogs = (
  current: readonly MedicineLog[],
  incoming: readonly MedicineLog[],
): MedicineLog[] => reconcileNewestById([...current, ...incoming])

const withOccurrenceState = (
  occurrences: readonly DueOccurrence[],
  logs: readonly MedicineLog[],
  now: Date,
): DueOccurrence[] => attachLogs(
  occurrences.map((occurrence) => ({
    ...occurrence,
    elapsed: isElapsed(occurrence.date, occurrence.time, now),
  })),
  logs,
)

interface PendingMedicineImport {
  configured: ConfiguredMedicineImport
  convertLegacyLogs: boolean
}

/** Resumable in-memory state for one explicit import action. Nothing here is persisted. */
interface MedicineImportSession {
  /** Candidates not resolved yet, in profile order. A failed candidate stays first. */
  medicines: readonly PendingMedicineImport[]
  /** Created or already existing medicines whose legacy rows the user asked to convert. */
  conversionMedicines: readonly Medicine[]
  convertLegacyLogs: boolean
  /** Legacy rows, read once before the first write whenever conversion was requested. */
  legacyRows: readonly RecordView<LegacyMedLog>[] | null
  /** Conversions not resolved yet, or null until every selected candidate is resolved. */
  logs: readonly LegacyLogConversion[] | null
  report: MedicineImportExecutionReport
}

type ImportedMedicineResult =
  | { outcome: 'created' | 'matched'; medicine: Medicine }
  | { outcome: 'collision' }

type LegacyLogResult = 'converted' | 'not_imported'

const flattenLegacyMedLogs = (response: unknown): RecordView<LegacyMedLog>[] => {
  if (!Array.isArray(response)) throw new TypeError('med_log list must be an array')
  return response.filter((row): row is RecordView<LegacyMedLog> =>
    isObject(row) && row.type === 'med_log' && typeof row.id === 'string' && row.id.length > 0)
}

const findByNormalizedName = (
  items: readonly Medicine[],
  normalizedName: string,
): Medicine | undefined => items.find((item) => normalizeName(item.name) === normalizedName)

const sameImportSource = (
  planned: { sourceIndex: number; normalizedName: string },
  selected: UnknownObject,
): boolean =>
  planned.sourceIndex === selected.sourceIndex && planned.normalizedName === selected.normalizedName

/**
 * Validates every selection against the current read-only plan before any request. The planned
 * candidate, not caller input, supplies the verbatim profile name, and the user's configuration is
 * mapped without defaults. A selection whose name is already saved becomes a match; it may still
 * ask to convert that medicine's legacy rows.
 */
const prepareMedicineImport = (
  profileNames: readonly unknown[],
  existing: readonly Medicine[],
  selections: readonly MedicineImportSelection[],
): { session: MedicineImportSession } | { error: string } => {
  if (!Array.isArray(selections)) return { error: MEDICINE_IMPORT_ERRORS.outdated }

  const plan = partitionMedicineImport(profileNames, existing)
  const medicines: PendingMedicineImport[] = []
  const conversionMedicines: Medicine[] = []
  const selectedIndexes = new Set<unknown>()
  let convertLegacyLogs = false

  for (const selection of selections as readonly unknown[]) {
    const candidate = isObject(selection) && isObject(selection.candidate)
      ? selection.candidate
      : null
    if (candidate === null || selectedIndexes.has(candidate.sourceIndex)) {
      return { error: MEDICINE_IMPORT_ERRORS.outdated }
    }
    selectedIndexes.add(candidate.sourceIndex)
    const convert = (selection as UnknownObject).importLegacyLogs === true

    const planned = plan.candidates.find((entry) => sameImportSource(entry, candidate))
    if (planned) {
      const configured = configureMedicineImport(
        planned,
        (selection as UnknownObject).draft as MedicineImportSelection['draft'],
      )
      if ('error' in configured) return configured
      medicines.push({ configured: configured.data, convertLegacyLogs: convert })
      convertLegacyLogs ||= convert
      continue
    }

    const match = plan.matched.find((entry) => sameImportSource(entry, candidate))
    if (!match) return { error: MEDICINE_IMPORT_ERRORS.outdated }
    const medicine = existing.find((item) => item.id === match.recordId)
    if (convert && medicine) {
      conversionMedicines.push(cloneMedicine(medicine))
      convertLegacyLogs = true
    }
  }

  medicines.sort((left, right) => left.configured.sourceIndex - right.configured.sourceIndex)
  return {
    session: {
      medicines,
      conversionMedicines,
      convertLegacyLogs,
      legacyRows: null,
      logs: null,
      report: {
        created: 0,
        matched: plan.matched.length,
        skipped: plan.skipped.length + plan.candidates.length - medicines.length,
        notImported: plan.invalid.length,
        convertedLogs: 0,
        incomplete: medicines.length,
      },
    },
  }
}

/**
 * Loads medicines and mergeable log ranges independently. A failed retry retains the last
 * confirmed data, while per-range versions and owned rollover timers prevent stale or unmounted
 * work from committing.
 */
export function useMedicines(): UseMedicinesResult {
  const profile = useOptionalProfile()
  const patchProfile = useOptionalProfilePatch()
  const bus = useBunnyBus()

  const [medicineState, setMedicineState] = useState<ResourceState<Medicine>>({
    items: [],
    loading: true,
    error: null,
  })
  const [logState, setLogState] = useState<ResourceState<MedicineLog>>({
    items: [],
    loading: true,
    error: null,
  })
  const [projectionNow, setProjectionNow] = useState(() => new Date())
  const [actionLoading, setActionLoading] = useState(false)
  const [action, setAction] = useState<MedicineAction | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [failedDraft, setFailedDraft] = useState<MedicineDraft | null>(null)
  const [retryState, setRetryState] = useState<MedicineRetryState | null>(null)
  const [structuredModeSaving, setStructuredModeSaving] = useState(false)
  const [structuredModeError, setStructuredModeError] = useState<string | null>(null)
  const [importReport, setImportReport] = useState<MedicineImportExecutionReport | null>(null)

  const mountedRef = useRef(false)
  const medicineItemsRef = useRef<Medicine[]>([])
  const logItemsRef = useRef<MedicineLog[]>([])
  const actionLockRef = useRef(false)
  const retryRef = useRef<MedicineRetryState | null>(null)
  const structuredModeRef = useRef(profile.structuredMedicines === true)
  const structuredModePatchRef = useRef<Promise<boolean> | null>(null)
  const repairAttemptedRef = useRef(false)
  /** True after one medicine list succeeds, so import duplicate checks see saved names. */
  const medicinesConfirmedRef = useRef(false)
  const importRetryRef = useRef<MedicineImportSession | null>(null)
  const medicineRequestRef = useRef(0)
  const logRequestRef = useRef(0)
  const logRangeRequestRef = useRef(new Map<string, number>())
  const activeLogRequestsRef = useRef(new Set<number>())
  /** Medicine ids confirmed deleted by a 204. Server UUIDs are never reused. */
  const deletedMedicineIdsRef = useRef(new Set<string>())
  const projectionDayRef = useRef(localDay(projectionNow))

  /**
   * Import counts and resume state describe only the latest action. Once a later action begins or
   * fails, or a new import is rejected before any request, keeping them would show stale counts
   * and a retry that no longer exists.
   */
  const discardImportProgress = useCallback(() => {
    importRetryRef.current = null
    if (mountedRef.current) setImportReport(null)
  }, [])

  const beginAction = useCallback((nextAction: MedicineAction): boolean => {
    if (actionLockRef.current) return false
    actionLockRef.current = true
    retryRef.current = null
    if (nextAction !== 'import') discardImportProgress()
    if (mountedRef.current) {
      setAction(nextAction)
      setActionLoading(true)
      setActionError(null)
      setFailedDraft(null)
      setRetryState(null)
    }
    return true
  }, [discardImportProgress])

  const finishAction = useCallback(() => {
    actionLockRef.current = false
    retryRef.current = null
    if (mountedRef.current) {
      setAction(null)
      setActionLoading(false)
      setActionError(null)
      setFailedDraft(null)
      setRetryState(null)
    }
  }, [])

  const failAction = useCallback((
    failedAction: MedicineAction,
    message: string,
    retry: MedicineRetryState | null,
    draft: MedicineDraft | null = null,
  ) => {
    actionLockRef.current = false
    retryRef.current = retry
    // Validation failures skip beginAction, so a different failed action discards here too.
    if (failedAction !== 'import') discardImportProgress()
    if (mountedRef.current) {
      setAction(failedAction)
      setActionLoading(false)
      setActionError(message)
      setFailedDraft(draft === null ? null : cloneMedicineDraft(draft))
      setRetryState(retry)
    }
  }, [discardImportProgress])

  const persistStructuredMode = useCallback(async (): Promise<boolean> => {
    if (structuredModeRef.current || profile.structuredMedicines === true) {
      structuredModeRef.current = true
      if (mountedRef.current) setStructuredModeError(null)
      return true
    }
    // The production page is inside AuthProvider. Keeping read-only mounting optional preserves
    // isolated projection tests and, importantly, never falls back to writing a false value.
    if (patchProfile === null) return true
    if (structuredModePatchRef.current !== null) return structuredModePatchRef.current

    if (mountedRef.current) {
      setStructuredModeSaving(true)
      setStructuredModeError(null)
    }
    const request = patchProfile({ structuredMedicines: true })
      .then(() => {
        structuredModeRef.current = true
        if (mountedRef.current) setStructuredModeError(null)
        return true
      })
      .catch(() => {
        if (mountedRef.current) setStructuredModeError(STRUCTURED_MEDICINES_MODE_ERROR)
        return false
      })
      .finally(() => {
        if (structuredModePatchRef.current === request) structuredModePatchRef.current = null
        if (mountedRef.current) setStructuredModeSaving(false)
      })
    structuredModePatchRef.current = request
    return request
  }, [patchProfile, profile.structuredMedicines])

  const retryStructuredMode = useCallback(async (): Promise<boolean> => {
    if (structuredModeRef.current || profile.structuredMedicines === true) return true
    if (medicineItemsRef.current.length === 0 || patchProfile === null) return false
    repairAttemptedRef.current = true
    return persistStructuredMode()
  }, [patchProfile, persistStructuredMode, profile.structuredMedicines])

  // A confirmed write proves only its own record. These reconcilers therefore keep a failed list's
  // error, so its retry control stays visible and partial rows never look like a loaded list.

  const upsertSavedMedicine = useCallback((saved: Medicine, replacedId?: string) => {
    // Invalidate an older list request so it cannot overwrite this later server response. That
    // request cleared the list error when it started, so only its loading flag needs settling.
    medicineRequestRef.current += 1
    const items = reconcileSavedMedicine(medicineItemsRef.current, saved, replacedId)
    medicineItemsRef.current = items
    if (mountedRef.current) {
      setMedicineState((current) => ({ items, loading: false, error: current.error }))
    }
  }, [])

  const upsertSavedLog = useCallback((saved: MedicineLog) => {
    const items = reconcileSavedMedicineLog(logItemsRef.current, saved)
    logItemsRef.current = items
    if (mountedRef.current) setLogState((current) => ({ ...current, items }))
  }, [])

  const removeConfirmedLog = useCallback((removed: MedicineLog) => {
    // A list response started before the 204 must not reintroduce the deleted row.
    logRangeRequestRef.current.clear()
    const items = logItemsRef.current.filter((item) =>
      item.id !== removed.id && item.clientId !== removed.clientId)
    logItemsRef.current = items
    if (mountedRef.current) setLogState((current) => ({ ...current, items }))
  }, [])

  const removeConfirmedMedicine = useCallback((medicineId: string) => {
    // Tombstone before reconciling. A list request that started before the 204 can then still
    // merge unrelated rows, but it can never restore this medicine or one of its cascaded logs.
    deletedMedicineIdsRef.current.add(medicineId)
    const keepMedicine = (item: Medicine): boolean => item.id !== medicineId
    const keepLog = (log: MedicineLog): boolean => log.medicineId !== medicineId

    const medicines = medicineItemsRef.current.filter(keepMedicine)
    medicineItemsRef.current = medicines
    logItemsRef.current = logItemsRef.current.filter(keepLog)
    if (!mountedRef.current) return

    setMedicineState((current) => ({ ...current, items: medicines }))
    // Range loads merge inside a state updater, so filter the queued state as well as the ref.
    setLogState((current) => {
      const items = current.items.filter(keepLog)
      logItemsRef.current = items
      return { ...current, items }
    })
  }, [])

  const performCreate = useCallback(async (
    originalDraft: MedicineDraft,
    retryClientId?: string,
  ): Promise<Medicine | null> => {
    if (actionLockRef.current) return null
    const draft = cloneMedicineDraft(originalDraft)
    const built = buildMedicine(draft, draft.startDate)
    if ('error' in built) {
      failAction('create', built.error, null, draft)
      return null
    }
    if (!beginAction('create')) return null

    const clientId = retryClientId ?? newClientId()
    try {
      const response = await records.create<MedicineData>('medicine', {
        clientId,
        date: draft.startDate,
        data: built.data,
      }, { care: true })
      const saved = parseSavedMedicine(response)
      upsertSavedMedicine(saved)
      repairAttemptedRef.current = true
      await persistStructuredMode()
      finishAction()
      return saved
    } catch {
      failAction('create', MEDICINE_ACTION_ERRORS.create, {
        action: 'create',
        draft,
        clientId,
      }, draft)
      return null
    }
  }, [beginAction, failAction, finishAction, persistStructuredMode, upsertSavedMedicine])

  const create = useCallback(
    (draft: MedicineDraft) => performCreate(draft),
    [performCreate],
  )

  const performUpdate = useCallback(async (
    originalMedicine: Medicine,
    originalDraft: MedicineDraft,
  ): Promise<Medicine | null> => {
    if (actionLockRef.current) return null
    const medicine = cloneMedicine(originalMedicine)
    const draft = cloneMedicineDraft(originalDraft)
    const built = buildMedicine(draft, draft.startDate)
    if ('error' in built) {
      failAction('update', built.error, null, draft)
      return null
    }
    if (!beginAction('update')) return null

    try {
      const response = await records.update<MedicineData>('medicine', medicine.id, {
        date: draft.startDate,
        data: built.data,
      }, { care: true })
      const saved = parseSavedMedicine(response)
      upsertSavedMedicine(saved, medicine.id)
      repairAttemptedRef.current = true
      await persistStructuredMode()
      finishAction()
      return saved
    } catch {
      failAction('update', MEDICINE_ACTION_ERRORS.update, {
        action: 'update',
        medicine,
        draft,
      }, draft)
      return null
    }
  }, [beginAction, failAction, finishAction, persistStructuredMode, upsertSavedMedicine])

  const update = useCallback(
    (medicine: Medicine, draft: MedicineDraft) => performUpdate(medicine, draft),
    [performUpdate],
  )

  const performArchiveChange = useCallback(async (
    originalMedicine: Medicine,
    status: 'active' | 'archived',
  ): Promise<boolean> => {
    if (actionLockRef.current) return false
    const current = medicineItemsRef.current.find((item) => item.id === originalMedicine.id)
    const medicine = cloneMedicine(current ?? originalMedicine)
    const nextAction: 'archive' | 'restore' = status === 'archived' ? 'archive' : 'restore'
    const built = buildMedicine({ ...dataFromMedicine(medicine), status }, medicine.date)
    if ('error' in built) {
      failAction(nextAction, built.error, null)
      return false
    }
    if (!beginAction(nextAction)) return false

    try {
      const response = await records.update<MedicineData>('medicine', medicine.id, {
        date: medicine.date,
        data: built.data,
      }, { care: true })
      const saved = parseSavedMedicine(response)
      upsertSavedMedicine(saved, medicine.id)
      repairAttemptedRef.current = true
      await persistStructuredMode()
      finishAction()
      return true
    } catch {
      failAction(nextAction, MEDICINE_ACTION_ERRORS[nextAction], {
        action: nextAction,
        medicine,
      })
      return false
    }
  }, [beginAction, failAction, finishAction, persistStructuredMode, upsertSavedMedicine])

  const archive = useCallback(
    (medicine: Medicine) => performArchiveChange(medicine, 'archived'),
    [performArchiveChange],
  )
  const restore = useCallback(
    (medicine: Medicine) => performArchiveChange(medicine, 'active'),
    [performArchiveChange],
  )

  const performRemove = useCallback(async (requestedMedicine: Medicine): Promise<boolean> => {
    if (actionLockRef.current) return false

    const medicine = cloneMedicine(requestedMedicine)
    // The id becomes a DELETE path segment, so only a server-shaped UUID may reach the request.
    if (!isUuid(medicine.id)) {
      failAction('remove', MEDICINE_ACTION_ERRORS.remove, null)
      return false
    }
    if (!beginAction('remove')) return false

    try {
      // The backend deletes the medicine and every associated log in one transaction. Only an
      // exact 204 acknowledges the committed cascade; any other response leaves state untouched.
      await records.remove('medicine', medicine.id, { requireNoContent: true })
    } catch {
      failAction('remove', MEDICINE_ACTION_ERRORS.remove, { action: 'remove', medicine })
      return false
    }

    removeConfirmedMedicine(medicine.id)
    finishAction()
    return true
  }, [beginAction, failAction, finishAction, removeConfirmedMedicine])

  // Confirmation belongs to the caller's dialog, which discloses that associated logs are
  // deleted too. Invoking this method means the user already confirmed.
  const remove = useCallback(
    (medicine: Medicine) => performRemove(medicine),
    [performRemove],
  )

  const performMark = useCallback(async (
    originalOccurrence: DueOccurrence,
    status: MedicineLogStatus,
  ): Promise<MedicineLog | null> => {
    if (actionLockRef.current) return null

    const occurrence = cloneOccurrence(originalOccurrence)
    let clientId: string
    try {
      clientId = scheduledClientId(occurrence.medicineId, occurrence.date, occurrence.time)
    } catch {
      failAction('mark', MEDICINE_LOG_ACTION_ERRORS.mark, null)
      return null
    }
    if (occurrence.key !== clientId) {
      failAction('mark', MEDICINE_LOG_ACTION_ERRORS.mark, null)
      return null
    }

    const now = new Date()
    if (compareLocalDays(occurrence.date, localDay(now)) > 0) {
      failAction('mark', MEDICINE_LOG_ACTION_ERRORS.future, null)
      return null
    }

    const existing = logItemsRef.current.find((log) => log.clientId === clientId)
    if (existing && (
      existing.medicineId !== occurrence.medicineId
      || existing.date !== occurrence.date
      || existing.scheduledTime !== occurrence.time
      || scheduledKeyForLog(existing) !== clientId
    )) {
      failAction('mark', MEDICINE_LOG_ACTION_ERRORS.mark, null)
      return null
    }

    const built = buildMedicineLog({
      medicineId: occurrence.medicineId,
      scheduledTime: occurrence.time,
      status,
      loggedAt: now.toISOString(),
      ...(existing?.note === undefined ? {} : { note: existing.note }),
    }, occurrence.date, now)
    if ('error' in built) {
      failAction('mark', built.error, null)
      return null
    }
    if (!beginAction('mark')) return null

    try {
      const response = existing
        ? await records.update<MedicineLogData>('medicine_log', existing.id, {
            date: occurrence.date,
            data: built.data,
          }, { care: true })
        : await records.create<MedicineLogData>('medicine_log', {
            clientId,
            date: occurrence.date,
            data: built.data,
          }, { care: true })

      let saved = parseSavedMedicineLog(response, occurrence.date, new Date())
      if (
        saved.clientId !== clientId
        || saved.medicineId !== occurrence.medicineId
        || saved.scheduledTime !== occurrence.time
        || (existing !== undefined && saved.id !== existing.id)
      ) {
        throw new TypeError('medicine_log response did not match the occurrence')
      }

      // An idempotent POST may return the row from an earlier attempt. Reconcile the latest
      // explicit mark through that returned id while retaining any already-saved note.
      if (existing === undefined && !sameLogData(saved, built.data)) {
        const desired = buildMedicineLog({
          ...built.data,
          ...(saved.note === undefined ? {} : { note: saved.note }),
        }, occurrence.date, now)
        if ('error' in desired) throw new TypeError('medicine_log retry data was invalid')

        const updated = await records.update<MedicineLogData>('medicine_log', saved.id, {
          date: occurrence.date,
          data: desired.data,
        }, { care: true })
        saved = parseSavedMedicineLog(updated, occurrence.date, new Date())
        if (
          saved.clientId !== clientId
          || saved.medicineId !== occurrence.medicineId
          || saved.scheduledTime !== occurrence.time
          || !sameLogData(saved, desired.data)
        ) {
          throw new TypeError('medicine_log idempotent update did not match the occurrence')
        }
      } else if (!sameLogData(saved, built.data)) {
        throw new TypeError('medicine_log update did not preserve the requested state')
      }

      upsertSavedLog(saved)
      finishAction()
      if (status === 'taken') {
        bus.react('happy', { line: CARE_REACTION_LINES.taken })
      }
      return saved
    } catch {
      failAction('mark', MEDICINE_LOG_ACTION_ERRORS.mark, {
        action: 'mark',
        occurrence,
        status,
      })
      return null
    }
  }, [beginAction, bus, failAction, finishAction, upsertSavedLog])

  const mark = useCallback(
    (occurrence: DueOccurrence, status: MedicineLogStatus) => performMark(occurrence, status),
    [performMark],
  )

  const performEditLog = useCallback(async (
    requestedLog: MedicineLog,
    requestedPatch: MedicineLogPatch,
  ): Promise<MedicineLog | null> => {
    if (actionLockRef.current) return null

    const current = logItemsRef.current.find((log) => log.id === requestedLog.id)
    const patch = cloneMedicineLogPatch(requestedPatch)
    if (!current || scheduledKeyForLog(current) !== current.clientId) {
      failAction('editLog', MEDICINE_LOG_ACTION_ERRORS.editLog, null)
      return null
    }

    const now = new Date()
    if (compareLocalDays(current.date, localDay(now)) > 0) {
      failAction('editLog', MEDICINE_LOG_ACTION_ERRORS.future, null)
      return null
    }

    const built = buildMedicineLog({
      medicineId: current.medicineId,
      scheduledTime: current.scheduledTime,
      status: current.status,
      loggedAt: current.loggedAt,
      ...(current.note === undefined ? {} : { note: current.note }),
      ...patch,
    }, current.date, now)
    if ('error' in built) {
      failAction('editLog', built.error, null)
      return null
    }
    if (
      built.data.scheduledTime === undefined
      || scheduledClientId(current.medicineId, current.date, built.data.scheduledTime)
        !== current.clientId
    ) {
      failAction('editLog', MEDICINE_LOG_ACTION_ERRORS.editLog, null)
      return null
    }
    if (!beginAction('editLog')) return null

    try {
      const response = await records.update<MedicineLogData>('medicine_log', current.id, {
        date: current.date,
        data: built.data,
      }, { care: true })
      const saved = parseSavedMedicineLog(response, current.date, new Date())
      if (
        saved.id !== current.id
        || saved.clientId !== current.clientId
        || saved.date !== current.date
        || scheduledKeyForLog(saved) !== current.clientId
        || !sameLogData(saved, built.data)
      ) {
        throw new TypeError('medicine_log edit response was invalid')
      }

      upsertSavedLog(saved)
      finishAction()
      return saved
    } catch {
      failAction('editLog', MEDICINE_LOG_ACTION_ERRORS.editLog, {
        action: 'editLog',
        log: cloneMedicineLog(current),
        patch,
      })
      return null
    }
  }, [beginAction, failAction, finishAction, upsertSavedLog])

  const editLog = useCallback(
    (log: MedicineLog, patch: MedicineLogPatch) => performEditLog(log, patch),
    [performEditLog],
  )

  const performUndo = useCallback(async (requestedLog: MedicineLog): Promise<boolean> => {
    if (actionLockRef.current) return false

    const current = logItemsRef.current.find((log) => log.id === requestedLog.id)
    if (!current || scheduledKeyForLog(current) !== current.clientId) {
      failAction('undo', MEDICINE_LOG_ACTION_ERRORS.undo, null)
      return false
    }

    const now = new Date()
    if (compareLocalDays(current.date, localDay(now)) > 0) {
      failAction('undo', MEDICINE_LOG_ACTION_ERRORS.future, null)
      return false
    }
    if (!beginAction('undo')) return false

    try {
      await records.remove('medicine_log', current.id, { requireNoContent: true })
      removeConfirmedLog(current)
      finishAction()
      return true
    } catch {
      failAction('undo', MEDICINE_LOG_ACTION_ERRORS.undo, {
        action: 'undo',
        log: cloneMedicineLog(current),
      })
      return false
    }
  }, [beginAction, failAction, finishAction, removeConfirmedLog])

  const undo = useCallback(
    (log: MedicineLog) => performUndo(log),
    [performUndo],
  )

  const performLogAsNeeded = useCallback(async (
    requestedMedicine: Medicine,
    requestedDraft: AsNeededDraft,
    retryClientId?: string,
  ): Promise<MedicineLog | null> => {
    if (actionLockRef.current) return null

    const draft = cloneAsNeededDraft(requestedDraft)
    const current = medicineItemsRef.current.find((item) => item.id === requestedMedicine.id)
    if (!current || current.scheduleMode !== 'as_needed' || current.status !== 'active') {
      failAction('logAsNeeded', MEDICINE_LOG_ACTION_ERRORS.asNeededUnavailable, null)
      return null
    }
    const medicine = cloneMedicine(current)

    const now = new Date()
    if (parseLocalDate(draft.date) !== null && compareLocalDays(draft.date, localDay(now)) > 0) {
      failAction('logAsNeeded', MEDICINE_LOG_ACTION_ERRORS.asNeededFuture, null)
      return null
    }

    const built = buildMedicineLog({
      medicineId: medicine.id,
      status: draft.status,
      loggedAt: draft.loggedAt,
      ...(draft.scheduledTime === undefined ? {} : { scheduledTime: draft.scheduledTime }),
      ...(draft.note === undefined ? {} : { note: draft.note }),
    }, draft.date, now)
    if ('error' in built) {
      failAction('logAsNeeded', built.error, null)
      return null
    }
    const date = draft.date as ISODate

    let clientId: string
    try {
      // Every new entry gets a fresh key; only an explicit retry of this entry reuses it.
      clientId = retryClientId ?? asNeededClientId(medicine.id)
    } catch {
      failAction('logAsNeeded', MEDICINE_LOG_ACTION_ERRORS.logAsNeeded, null)
      return null
    }
    if (!beginAction('logAsNeeded')) return null

    try {
      const response = await records.create<MedicineLogData>('medicine_log', {
        clientId,
        date,
        data: built.data,
      }, { care: true })
      const saved = parseSavedMedicineLog(response, date, new Date())
      if (saved.clientId !== clientId || saved.medicineId !== medicine.id) {
        throw new TypeError('medicine_log response did not match the as-needed entry')
      }

      // The key belongs to this one entry, so an idempotent retry returns the same entry. The
      // returned server record is authoritative and replaces any copy with its id or key.
      upsertSavedLog(saved)
      finishAction()
      return saved
    } catch {
      failAction('logAsNeeded', MEDICINE_LOG_ACTION_ERRORS.logAsNeeded, {
        action: 'logAsNeeded',
        medicine,
        draft,
        clientId,
      })
      return null
    }
  }, [beginAction, failAction, finishAction, upsertSavedLog])

  const logAsNeeded = useCallback(
    (medicine: Medicine, draft: AsNeededDraft) => performLogAsNeeded(medicine, draft),
    [performLogAsNeeded],
  )

  const publishImportReport = useCallback((report: MedicineImportExecutionReport) => {
    if (mountedRef.current) setImportReport({ ...report })
  }, [])

  const executeMedicineImport = useCallback(async (
    configured: ConfiguredMedicineImport,
  ): Promise<ImportedMedicineResult> => {
    // A record saved earlier, by hand, or on another device already represents this name.
    // Reusing it needs no request and can never create a duplicate.
    const existing = findByNormalizedName(medicineItemsRef.current, configured.normalizedName)
    if (existing) return { outcome: 'matched', medicine: cloneMedicine(existing) }

    const create = (clientId: string): Promise<unknown> =>
      records.create<MedicineData>('medicine', {
        clientId,
        date: configured.date,
        data: configured.data,
      }, { care: true })

    // An idempotent response is accepted only with the expected type and Normalized_Name. One
    // mismatch earns the deterministic second key; a second mismatch is skipped, never updated.
    let resolution: MedicineImportResolution<unknown> = resolveMedicineImportResponse(
      configured,
      await create(configured.clientId),
      'primary',
    )
    if (resolution.outcome === 'retry') {
      resolution = resolveMedicineImportResponse(
        configured,
        await create(resolution.clientId),
        'retry',
      )
    }
    if (resolution.outcome !== 'matched') return { outcome: 'collision' }

    const saved = parseSavedMedicine(resolution.record)
    repairAttemptedRef.current = true
    upsertSavedMedicine(saved)
    return { outcome: 'created', medicine: saved }
  }, [upsertSavedMedicine])

  const executeLegacyLogConversion = useCallback(async (
    conversion: LegacyLogConversion,
  ): Promise<LegacyLogResult> => {
    // A confirmed log with this deterministic key already represents the fact. It is never
    // overwritten, so a structured mark always wins over an older legacy row.
    if (logItemsRef.current.some((log) => log.clientId === conversion.clientId)) return 'converted'

    const built = buildMedicineLog(conversion.data, conversion.date, new Date())
    if ('error' in built) return 'not_imported'

    const response: unknown = await records.create<MedicineLogData>('medicine_log', {
      clientId: conversion.clientId,
      date: conversion.date,
      data: built.data,
    }, { care: true })

    let saved: MedicineLog
    try {
      saved = parseSavedMedicineLog(response, conversion.date, new Date())
    } catch {
      return 'not_imported'
    }
    if (saved.clientId !== conversion.clientId || saved.medicineId !== conversion.medicineId) {
      return 'not_imported'
    }
    upsertSavedLog(saved)
    return 'converted'
  }, [upsertSavedLog])

  const performImport = useCallback(async (
    session: MedicineImportSession,
  ): Promise<MedicineImportExecutionReport | null> => {
    if (!beginAction('import')) return null
    importRetryRef.current = null

    let report: MedicineImportExecutionReport = { ...session.report }
    let pendingMedicines = [...session.medicines]
    let conversionMedicines = [...session.conversionMedicines]
    let legacyRows = session.legacyRows
    let pendingLogs = session.logs === null ? null : [...session.logs]
    let structuredModeRequested = false
    publishImportReport(report)

    // Keeps every completed entry and resumes from the first unresolved one on retry.
    const stop = (): MedicineImportExecutionReport => {
      importRetryRef.current = {
        medicines: pendingMedicines,
        conversionMedicines,
        convertLegacyLogs: session.convertLegacyLogs,
        legacyRows,
        logs: pendingLogs,
        report,
      }
      publishImportReport(report)
      failAction('import', MEDICINE_IMPORT_ERRORS.failed, { action: 'import' })
      return report
    }

    // Legacy rows are only read, and before the first write, so a failed read changes nothing.
    if (session.convertLegacyLogs && legacyRows === null) {
      try {
        legacyRows = flattenLegacyMedLogs(await records.list<LegacyMedLog>('med_log'))
      } catch {
        return stop()
      }
    }

    while (pendingMedicines.length > 0) {
      const [next, ...rest] = pendingMedicines
      let result: ImportedMedicineResult
      try {
        result = await executeMedicineImport(next.configured)
      } catch {
        return stop()
      }

      pendingMedicines = rest
      report = {
        ...report,
        created: report.created + (result.outcome === 'created' ? 1 : 0),
        matched: report.matched + (result.outcome === 'matched' ? 1 : 0),
        skipped: report.skipped + (result.outcome === 'collision' ? 1 : 0),
        incomplete: report.incomplete - 1,
      }
      if (result.outcome !== 'collision' && next.convertLegacyLogs) {
        conversionMedicines = [...conversionMedicines, result.medicine]
      }
      publishImportReport(report)

      if (result.outcome === 'created' && !structuredModeRequested) {
        // Record first, then the monotonic flag. A failed patch stays explicit retry work and
        // neither stops the import nor removes the saved medicine.
        structuredModeRequested = true
        await persistStructuredMode()
      }
    }

    if (session.convertLegacyLogs && pendingLogs === null) {
      const plan = planLegacyLogs(legacyRows ?? [], conversionMedicines, new Date())
      pendingLogs = plan.conversions
      report = {
        ...report,
        notImported: report.notImported + plan.notImported.length,
        incomplete: report.incomplete + plan.conversions.length,
      }
      publishImportReport(report)
    }

    while (pendingLogs !== null && pendingLogs.length > 0) {
      const [next, ...rest] = pendingLogs
      let result: LegacyLogResult
      try {
        result = await executeLegacyLogConversion(next)
      } catch {
        return stop()
      }

      pendingLogs = rest
      report = {
        ...report,
        convertedLogs: report.convertedLogs + (result === 'converted' ? 1 : 0),
        notImported: report.notImported + (result === 'not_imported' ? 1 : 0),
        incomplete: report.incomplete - 1,
      }
      publishImportReport(report)
    }

    importRetryRef.current = null
    finishAction()
    return report
  }, [
    beginAction,
    executeLegacyLogConversion,
    executeMedicineImport,
    failAction,
    finishAction,
    persistStructuredMode,
    publishImportReport,
  ])

  const importLegacy = useCallback(async (
    selections: readonly MedicineImportSelection[],
  ): Promise<MedicineImportExecutionReport | null> => {
    if (actionLockRef.current) return null
    if (!medicinesConfirmedRef.current) {
      discardImportProgress()
      failAction('import', MEDICINE_IMPORT_ERRORS.notReady, null)
      return null
    }

    const prepared = prepareMedicineImport(
      profile.medicines ?? [],
      medicineItemsRef.current,
      selections,
    )
    if ('error' in prepared) {
      // This rejected attempt sent nothing, so an earlier import's counts must not look like its result.
      discardImportProgress()
      failAction('import', prepared.error, null)
      return null
    }
    return performImport(prepared.session)
  }, [discardImportProgress, failAction, performImport, profile.medicines])

  const retryAction = useCallback(async (): Promise<boolean> => {
    const retry = retryRef.current
    if (retry === null || actionLockRef.current) return false
    if (retry.action === 'create') {
      return (await performCreate(retry.draft, retry.clientId)) !== null
    }
    if (retry.action === 'update') {
      return (await performUpdate(retry.medicine, retry.draft)) !== null
    }
    if (retry.action === 'mark') {
      return (await performMark(retry.occurrence, retry.status)) !== null
    }
    if (retry.action === 'editLog') {
      return (await performEditLog(retry.log, retry.patch)) !== null
    }
    if (retry.action === 'undo') return performUndo(retry.log)
    if (retry.action === 'logAsNeeded') {
      return (await performLogAsNeeded(retry.medicine, retry.draft, retry.clientId)) !== null
    }
    if (retry.action === 'remove') return performRemove(retry.medicine)
    if (retry.action === 'import') {
      const session = importRetryRef.current
      if (session === null) return false
      const report = await performImport(session)
      return report !== null && report.incomplete === 0
    }
    return performArchiveChange(
      retry.medicine,
      retry.action === 'archive' ? 'archived' : 'active',
    )
  }, [
    performArchiveChange,
    performCreate,
    performEditLog,
    performImport,
    performLogAsNeeded,
    performMark,
    performRemove,
    performUndo,
    performUpdate,
  ])

  const clearActionError = useCallback(() => {
    if (mountedRef.current) setActionError(null)
  }, [])

  const reloadMedicines = useCallback(async (): Promise<void> => {
    if (!mountedRef.current) return

    const request = medicineRequestRef.current + 1
    medicineRequestRef.current = request
    setMedicineState((current) => ({ ...current, loading: true, error: null }))

    const canCommit = () => mountedRef.current && medicineRequestRef.current === request
    try {
      const response: unknown = await records.list<MedicineData>('medicine')
      const items = flattenMedicines(response)
        .filter((item) => !deletedMedicineIdsRef.current.has(item.id))
      if (canCommit()) {
        medicineItemsRef.current = items
        medicinesConfirmedRef.current = true
        setMedicineState({ items, loading: false, error: null })
      }
    } catch {
      if (canCommit()) {
        setMedicineState((current) => ({
          ...current,
          loading: false,
          error: MEDICINES_LOAD_ERROR,
        }))
      }
    }
  }, [])

  const loadLogRange = useCallback(async (range: MedicineLogRange): Promise<void> => {
    if (!mountedRef.current) return

    const request = logRequestRef.current + 1
    logRequestRef.current = request
    const rangeKey = `${range.from}:${range.to}`
    logRangeRequestRef.current.set(rangeKey, request)
    activeLogRequestsRef.current.add(request)
    setLogState((current) => ({ ...current, loading: true, error: null }))

    let items: MedicineLog[] | null = null
    try {
      const response: unknown = await records.list<MedicineLogData>('medicine_log', range)
      items = flattenMedicineLogs(response, range, new Date())
    } catch {
      // The safe resource error is committed below only if this remains the newest request
      // for the exact range. A concurrent request for another history page may still merge.
    }

    activeLogRequestsRef.current.delete(request)
    if (!mountedRef.current) return

    if (logRangeRequestRef.current.get(rangeKey) !== request) {
      setLogState((current) => ({
        ...current,
        loading: activeLogRequestsRef.current.size > 0,
      }))
      return
    }
    logRangeRequestRef.current.delete(rangeKey)

    if (items === null) {
      setLogState((current) => ({
        ...current,
        loading: activeLogRequestsRef.current.size > 0,
        error: MEDICINE_LOGS_LOAD_ERROR,
      }))
      return
    }

    setLogState((current) => {
      // Checked when the merge applies, so a 204 that lands first still wins.
      const merged = mergeMedicineLogs(
        current.items,
        items.filter((log) => !deletedMedicineIdsRef.current.has(log.medicineId)),
      )
      logItemsRef.current = merged
      return {
        items: merged,
        loading: activeLogRequestsRef.current.size > 0,
        error: null,
      }
    })
  }, [])

  const reloadLogs = useCallback(async (): Promise<void> => {
    await loadLogRange(rollingLogRange(new Date()))
  }, [loadLogRange])

  const loadHistory = useCallback(async (from: ISODate, to: ISODate): Promise<void> => {
    const range = historyLogRange(from, to, new Date())
    if (range === null) return
    await loadLogRange(range)
  }, [loadLogRange])

  const reload = useCallback(async (): Promise<void> => {
    if (!mountedRef.current) return
    await Promise.all([reloadMedicines(), reloadLogs()])
  }, [reloadLogs, reloadMedicines])

  const refreshProjection = useCallback((now: Date): boolean => {
    if (!mountedRef.current) return false

    const nextDay = localDay(now)
    const dayChanged = nextDay !== projectionDayRef.current
    projectionDayRef.current = nextDay
    setProjectionNow(now)
    if (dayChanged) void reloadLogs()
    return dayChanged
  }, [reloadLogs])

  useEffect(() => {
    mountedRef.current = true
    const mountedAt = new Date()
    projectionDayRef.current = localDay(mountedAt)
    setProjectionNow(mountedAt)
    void reload()

    let disposed = false
    let midnightTimer: ReturnType<typeof setTimeout> | null = null

    const scheduleNextMidnight = (): void => {
      if (disposed) return
      if (midnightTimer !== null) clearTimeout(midnightTimer)

      const now = new Date()
      midnightTimer = setTimeout(() => {
        midnightTimer = null
        if (disposed) return
        refreshProjection(new Date())
        scheduleNextMidnight()
      }, millisecondsUntilNextLocalMidnight(now))
    }

    const checkRollover = (): void => {
      if (disposed) return
      if (refreshProjection(new Date())) scheduleNextMidnight()
    }

    scheduleNextMidnight()
    const rolloverGuard = setInterval(checkRollover, MEDICINE_ROLLOVER_GUARD_MS)
    const handleVisibilityChange = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        checkRollover()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }

    return () => {
      disposed = true
      mountedRef.current = false
      actionLockRef.current = false
      retryRef.current = null
      importRetryRef.current = null
      medicineRequestRef.current += 1
      logRequestRef.current += 1
      logRangeRequestRef.current.clear()
      activeLogRequestsRef.current.clear()
      if (midnightTimer !== null) clearTimeout(midnightTimer)
      clearInterval(rolloverGuard)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
    }
  }, [refreshProjection, reload])

  useEffect(() => {
    if (profile.structuredMedicines !== true) return
    structuredModeRef.current = true
    setStructuredModeError(null)
  }, [profile.structuredMedicines])

  useEffect(() => {
    if (!mountedRef.current || patchProfile === null || repairAttemptedRef.current) return
    if (medicineState.loading || medicineState.error !== null || medicineState.items.length === 0) return

    // This automatic Medicines-page recovery runs at most once per mount. A failed patch remains
    // explicit retry work and never removes or rewrites the already confirmed medicine records.
    repairAttemptedRef.current = true
    void persistStructuredMode()
  }, [
    medicineState.error,
    medicineState.items.length,
    medicineState.loading,
    patchProfile,
    persistStructuredMode,
  ])

  const medicines = medicineState.items
  const logs = logState.items
  const projectionMinute = `${localDay(projectionNow)}T${localHHMM(projectionNow)}`

  const projections = useMemo(() => {
    const todayDate = localDay(projectionNow) as ISODate
    const upcomingBounds = upcomingWindowBounds(projectionNow)

    return {
      active: medicines.filter((medicine) => medicine.status === 'active'),
      archived: medicines.filter((medicine) => medicine.status === 'archived'),
      today: withOccurrenceState(
        expandSchedule(medicines, todayDate, todayDate),
        logs,
        projectionNow,
      ),
      upcoming: withOccurrenceState(
        expandSchedule(medicines, upcomingBounds.from, upcomingBounds.to),
        logs,
        projectionNow,
      ),
      history: groupMedicineHistory(logs),
      summaries: {
        seven: adherenceSummary(medicines, logs, projectionNow, 7),
        thirty: adherenceSummary(medicines, logs, projectionNow, 30),
      },
    }
  // The minute key refreshes wall-clock projections from the owned clock lifecycle.
  }, [logs, medicines, projectionMinute])

  const importPlan = useMemo(
    () => partitionMedicineImport(profile.medicines ?? [], medicines),
    [medicines, profile.medicines],
  )

  const loading = medicineState.loading || logState.loading
  const error = medicineState.error ?? logState.error
  const empty = !loading && error === null && medicines.length === 0 && logs.length === 0
  const structuredMode =
    structuredModeRef.current || profile.structuredMedicines === true || medicines.length > 0

  return {
    medicines,
    allMedicines: medicines,
    logs,
    ...projections,
    loading,
    medicinesLoading: medicineState.loading,
    logsLoading: logState.loading,
    error,
    medicinesError: medicineState.error,
    logsError: logState.error,
    empty,
    structuredMode,
    structuredModeSaving,
    structuredModeError,
    retryStructuredMode,
    actionLoading,
    action,
    actionError,
    failedDraft,
    retryState,
    clearActionError,
    retryAction,
    create,
    update,
    archive,
    restore,
    remove,
    mark,
    editLog,
    undo,
    logAsNeeded,
    importPlan,
    importReport,
    importLegacy,
    loadHistory,
    reload,
    reloadMedicines,
    reloadLogs,
  }
}
