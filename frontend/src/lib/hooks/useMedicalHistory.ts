import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOptionalProfile } from '../auth'
import { useChosenConditions } from './useChosenConditions'
import { useBunnyBus } from '../bunny/reactionBus'
import {
  buildMedicalHistory,
  filterMedicalHistory,
  groupMedicalCategories,
  historySummaries,
  planHistoryImport,
  projectRelatedHealthRecords,
  relatedRouteFor,
  resolveHistoryImportResponse,
  sortMedicalTimeline,
  type HistoryDraft,
  type HistoryImportCandidate,
  type HistoryImportReport,
  type HistoryKind,
  type HistoryQuery,
  type HistorySummaries,
  type MedicalHistoryData,
  type MedicalHistoryRecord,
  type RelatedHealthLink,
  type RelatedHealthSection,
} from '../medicalHistory'
import { newClientId, records } from '../records'

export const DEFAULT_HISTORY_QUERY: Readonly<HistoryQuery> = Object.freeze({
  text: '',
  kind: null,
  status: null,
  archived: null,
  tag: null,
})

export const MEDICAL_HISTORY_LOAD_ERROR =
  'We could not load your medical history. Try again.'

export const RELATED_HISTORY_LOAD_ERRORS: Readonly<Record<RelatedHealthSection, string>> =
  Object.freeze({
    labs: 'We could not load lab results. Try again.',
    appointments: 'We could not load appointments. Try again.',
    notes: 'We could not load health notes. Try again.',
  })

export const MEDICAL_HISTORY_ACTION_ERRORS = Object.freeze({
  create: 'We could not add this history entry. Your draft is still here. Try again.',
  update: 'We could not save this history entry. Your draft is still here. Try again.',
  archive: 'We could not archive this history entry. Try again.',
  restore: 'We could not restore this history entry. Try again.',
  delete: 'We could not confirm that this history entry was deleted. Check and try again.',
  import: 'We could not finish importing profile history. Completed entries are saved. Try again.',
})

/** Generic copy only. It must never interpolate a title or other health identifier. */
export const MEDICAL_HISTORY_CREATED_REACTION_LINE =
  'A little organizing can make things feel clearer.'

export type RelatedHistoryLinks = Readonly<Record<RelatedHealthSection, RelatedHealthLink[]>>
export type RelatedHistoryLoading = Readonly<Record<RelatedHealthSection, boolean>>
export type RelatedHistoryErrors = Readonly<Record<RelatedHealthSection, string | null>>

export type MedicalHistoryAction =
  | 'create'
  | 'update'
  | 'archive'
  | 'restore'
  | 'delete'
  | 'import'

/** Import counts include every completed source entry plus the number still safe to retry. */
export interface HistoryImportExecutionReport extends HistoryImportReport {
  incomplete: number
}

/** Serializable in-memory retry input. No action is retried until the caller asks. */
export type MedicalHistoryRetryState =
  | { action: 'create'; draft: HistoryDraft; clientId: string }
  | { action: 'update'; record: MedicalHistoryRecord; draft: HistoryDraft }
  | { action: 'archive' | 'restore' | 'delete'; record: MedicalHistoryRecord }
  | { action: 'import' }

export interface UseMedicalHistoryResult {
  /** Valid, flattened `medical_history` rows. Malformed rows are omitted. */
  items: MedicalHistoryRecord[]
  filtered: MedicalHistoryRecord[]
  timeline: MedicalHistoryRecord[]
  categories: ReadonlyMap<HistoryKind, readonly MedicalHistoryRecord[]>
  summaries: HistorySummaries

  /** Valid display-only references. No source payload or copy/write operation is exposed. */
  related: RelatedHistoryLinks

  /** Primary History request state. Related and action failures never replace this error. */
  loading: boolean
  error: string | null
  reload(): Promise<void>

  /** Aggregate and per-section state for the three independent related requests. */
  relatedLoading: boolean
  relatedLoadingBySection: RelatedHistoryLoading
  relatedErrors: RelatedHistoryErrors
  /** Reload one failed section, or all related sections when `section` is omitted. */
  reloadRelated(section?: RelatedHealthSection): Promise<void>

  /** One write runs at a time. Failed values remain available in memory for the editor/retry UI. */
  actionLoading: boolean
  action: MedicalHistoryAction | null
  actionError: string | null
  failedDraft: HistoryDraft | null
  retryState: MedicalHistoryRetryState | null
  importReport: HistoryImportExecutionReport | null
  clearActionError(): void
  retryAction(): Promise<boolean>

  create(draft: HistoryDraft): Promise<MedicalHistoryRecord | null>
  update(
    record: MedicalHistoryRecord,
    draft: HistoryDraft,
  ): Promise<MedicalHistoryRecord | null>
  archive(record: MedicalHistoryRecord): Promise<boolean>
  restore(record: MedicalHistoryRecord): Promise<boolean>
  /** The UI must obtain explicit confirmation before calling this method. */
  remove(record: MedicalHistoryRecord): Promise<boolean>
  importProfile(): Promise<HistoryImportExecutionReport>
}

interface ResourceState<T> {
  items: T[]
  loading: boolean
  error: string | null
}

interface IndependentRecordList<T> extends ResourceState<T> {
  reload(): Promise<void>
  getItems(): readonly T[]
  updateItems(update: (items: readonly T[]) => T[]): void
}

const objectValue = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const nonEmptyText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

const normalizedInstant = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
}

/**
 * Flattens validated History record envelopes. The pure builder supplies the same field and
 * relationship checks as new records, while the required persisted fields are checked before
 * builder defaults can apply. Duplicate ids reconcile to the newest valid `updatedAt` value.
 */
const flattenMedicalHistory = (response: unknown): MedicalHistoryRecord[] => {
  if (!Array.isArray(response)) throw new TypeError('medical_history list must be an array')

  const now = new Date()
  const byId = new Map<string, MedicalHistoryRecord>()
  for (const row of response) {
    const view = objectValue(row)
    if (!view || view.type !== 'medical_history' || !nonEmptyText(view.id)) continue
    if (view.clientId !== null && typeof view.clientId !== 'string') continue

    const createdAt = normalizedInstant(view.createdAt)
    const updatedAt = normalizedInstant(view.updatedAt)
    const data = objectValue(view.data)
    if (!createdAt || !updatedAt || !data) continue

    // These fields are required in persisted records. Do not let draft-builder defaults repair
    // malformed server or legacy rows.
    if (typeof data.archived !== 'boolean' || typeof data.source !== 'string') continue

    const date = view.date === null || typeof view.date === 'string' ? view.date : undefined
    if (date === undefined) continue

    const built = buildMedicalHistory(data as Partial<MedicalHistoryData>, date, now)
    if ('error' in built) continue

    const item: MedicalHistoryRecord = {
      ...built.data,
      id: view.id,
      date: built.date,
      clientId: view.clientId,
      createdAt,
      updatedAt,
    }
    const previous = byId.get(item.id)
    if (!previous || item.updatedAt > previous.updatedAt) byId.set(item.id, item)
  }
  return [...byId.values()]
}

const parseSavedHistory = (response: unknown): MedicalHistoryRecord => {
  const parsed = flattenMedicalHistory([response])
  if (parsed.length !== 1) throw new TypeError('medical_history response was invalid')
  return parsed[0]
}

const relatedParser = (section: RelatedHealthSection) => (response: unknown): RelatedHealthLink[] => {
  if (!Array.isArray(response)) throw new TypeError(`${section} list must be an array`)
  return projectRelatedHealthRecords(response).filter((link) => link.section === section)
}

const parseLabs = relatedParser('labs')
const parseAppointments = relatedParser('appointments')
const parseNotes = relatedParser('notes')

/** One independently retryable Record API list. Failed reloads retain the last confirmed rows. */
function useIndependentRecordList<T>(
  type: string,
  parse: (response: unknown) => T[],
  safeError: string,
): IndependentRecordList<T> {
  const [state, setState] = useState<ResourceState<T>>({
    items: [],
    loading: true,
    error: null,
  })
  const itemsRef = useRef<T[]>([])
  const mounted = useRef(false)
  const requestVersion = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      requestVersion.current += 1
    }
  }, [])

  const reload = useCallback(async (): Promise<void> => {
    const version = requestVersion.current + 1
    requestVersion.current = version
    if (mounted.current) {
      setState((current) => ({ ...current, loading: true, error: null }))
    }

    try {
      // Reads deliberately use no care-write headers. The current JWT remains owned by records/api.
      const response: unknown = await records.list(type)
      const items = parse(response)
      if (mounted.current && requestVersion.current === version) {
        itemsRef.current = items
        setState({ items, loading: false, error: null })
      }
    } catch {
      if (mounted.current && requestVersion.current === version) {
        setState((current) => ({ ...current, loading: false, error: safeError }))
      }
    }
  }, [parse, safeError, type])

  useEffect(() => {
    void reload()
  }, [reload])

  const getItems = useCallback((): readonly T[] => itemsRef.current, [])

  const updateItems = useCallback((update: (items: readonly T[]) => T[]) => {
    // A stale list response must not overwrite a later authoritative write response.
    requestVersion.current += 1
    const items = update(itemsRef.current)
    itemsRef.current = items
    if (mounted.current) {
      setState((current) => ({ ...current, items, loading: false }))
    }
  }, [])

  return { ...state, reload, getItems, updateItems }
}

const cloneDraft = (draft: HistoryDraft): HistoryDraft => ({
  ...draft,
  ...(draft.tags === undefined ? {} : { tags: [...draft.tags] }),
})

const cloneRecord = (record: MedicalHistoryRecord): MedicalHistoryRecord => ({
  ...record,
  ...(record.tags === undefined ? {} : { tags: [...record.tags] }),
})

const dataFromRecord = (record: MedicalHistoryRecord): MedicalHistoryData => ({
  kind: record.kind,
  title: record.title,
  archived: record.archived,
  source: record.source,
  ...(record.status === undefined ? {} : { status: record.status }),
  ...(record.year === undefined ? {} : { year: record.year }),
  ...(record.dateUncertain === undefined ? {} : { dateUncertain: record.dateUncertain }),
  ...(record.clinician === undefined ? {} : { clinician: record.clinician }),
  ...(record.place === undefined ? {} : { place: record.place }),
  ...(record.notes === undefined ? {} : { notes: record.notes }),
  ...(record.tags === undefined ? {} : { tags: [...record.tags] }),
  ...(record.reaction === undefined ? {} : { reaction: record.reaction }),
  ...(record.severity === undefined ? {} : { severity: record.severity }),
})

const hasOwn = (value: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(value, key)

const buildUpdatedHistory = (
  record: MedicalHistoryRecord,
  draft: HistoryDraft,
): ReturnType<typeof buildMedicalHistory> => {
  const input: Partial<MedicalHistoryData> = {
    ...dataFromRecord(record),
    ...draft,
    source: record.source,
    archived: record.archived,
  }

  // A kind change should not accidentally retain allergy-only fields from the saved record.
  if (draft.kind !== undefined && draft.kind !== 'allergy') {
    if (!hasOwn(draft, 'reaction')) delete input.reaction
    if (!hasOwn(draft, 'severity')) delete input.severity
  }

  let date = hasOwn(draft, 'date') ? draft.date ?? null : record.date
  if (hasOwn(draft, 'year') && draft.year !== undefined && !hasOwn(draft, 'date')) {
    date = null
  }
  if (date !== null && hasOwn(draft, 'date') && !hasOwn(draft, 'year')) {
    delete input.year
  }

  return buildMedicalHistory(input, date)
}

const reconcileRecord = (
  items: readonly MedicalHistoryRecord[],
  saved: MedicalHistoryRecord,
  replacedId?: string,
): MedicalHistoryRecord[] => [
  ...items.filter((item) => item.id !== saved.id && item.id !== replacedId),
  saved,
]

const emptyImportReport = (): HistoryImportExecutionReport => ({
  created: 0,
  matched: 0,
  skipped: 0,
  invalid: 0,
  incomplete: 0,
})

type ImportCandidateResult =
  | { outcome: 'created'; record: MedicalHistoryRecord }
  | { outcome: 'skipped' }

interface HistoryImportRetrySession {
  /** The failed candidate followed by candidates not attempted yet, in original profile order. */
  candidates: HistoryImportCandidate[]
  /** Cumulative counts from the original import action. */
  report: HistoryImportExecutionReport
}

/**
 * Loads History and related records independently, then owns History-only writes. Related data is
 * display-only and never participates in a create, update, import, or delete request.
 */
export function useMedicalHistory(
  query: HistoryQuery = DEFAULT_HISTORY_QUERY,
): UseMedicalHistoryResult {
  const profile = useOptionalProfile()
  const chosenConditions = useChosenConditions()
  const bus = useBunnyBus()
  const history = useIndependentRecordList(
    'medical_history',
    flattenMedicalHistory,
    MEDICAL_HISTORY_LOAD_ERROR,
  )
  const labs = useIndependentRecordList(
    'lab_result',
    parseLabs,
    RELATED_HISTORY_LOAD_ERRORS.labs,
  )
  const appointments = useIndependentRecordList(
    'appointment',
    parseAppointments,
    RELATED_HISTORY_LOAD_ERRORS.appointments,
  )
  const notes = useIndependentRecordList(
    'health_note',
    parseNotes,
    RELATED_HISTORY_LOAD_ERRORS.notes,
  )

  const mountedRef = useRef(false)
  const actionLockRef = useRef(false)
  const retryRef = useRef<MedicalHistoryRetryState | null>(null)
  const importRetryRef = useRef<HistoryImportRetrySession | null>(null)
  const importReportRef = useRef<HistoryImportExecutionReport | null>(null)

  const [actionLoading, setActionLoading] = useState(false)
  const [action, setAction] = useState<MedicalHistoryAction | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [failedDraft, setFailedDraft] = useState<HistoryDraft | null>(null)
  const [retryState, setRetryState] = useState<MedicalHistoryRetryState | null>(null)
  const [importReport, setImportReport] = useState<HistoryImportExecutionReport | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      actionLockRef.current = false
      retryRef.current = null
      importRetryRef.current = null
    }
  }, [])

  const filtered = useMemo(
    () => filterMedicalHistory(history.items, query),
    [
      history.items,
      query.archived,
      query.kind,
      query.status,
      query.tag,
      query.text,
    ],
  )
  const timeline = useMemo(() => sortMedicalTimeline(filtered), [filtered])
  const categories = useMemo(() => groupMedicalCategories(filtered), [filtered])
  const summaries = useMemo(() => historySummaries(history.items), [history.items])

  const related = useMemo<RelatedHistoryLinks>(() => {
    // Links to a condition hub the user did not choose fall back to /health.
    const safe = (links: RelatedHealthLink[]): RelatedHealthLink[] =>
      links.map((link) => {
        const to = relatedRouteFor(link.to, chosenConditions)
        return to === link.to ? link : { ...link, to }
      })
    return { labs: safe(labs.items), appointments: appointments.items, notes: safe(notes.items) }
  }, [appointments.items, chosenConditions, labs.items, notes.items])

  const relatedLoadingBySection = useMemo<RelatedHistoryLoading>(() => ({
    labs: labs.loading,
    appointments: appointments.loading,
    notes: notes.loading,
  }), [appointments.loading, labs.loading, notes.loading])

  const relatedErrors = useMemo<RelatedHistoryErrors>(() => ({
    labs: labs.error,
    appointments: appointments.error,
    notes: notes.error,
  }), [appointments.error, labs.error, notes.error])

  const reloadRelated = useCallback(async (section?: RelatedHealthSection): Promise<void> => {
    if (section === 'labs') return labs.reload()
    if (section === 'appointments') return appointments.reload()
    if (section === 'notes') return notes.reload()
    await Promise.all([labs.reload(), appointments.reload(), notes.reload()])
  }, [appointments.reload, labs.reload, notes.reload])

  const beginAction = useCallback((nextAction: MedicalHistoryAction): boolean => {
    if (actionLockRef.current) return false
    actionLockRef.current = true
    retryRef.current = null
    if (nextAction !== 'import') importRetryRef.current = null
    if (mountedRef.current) {
      setAction(nextAction)
      setActionLoading(true)
      setActionError(null)
      setFailedDraft(null)
      setRetryState(null)
    }
    return true
  }, [])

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
    failedAction: MedicalHistoryAction,
    message: string,
    retry: MedicalHistoryRetryState | null,
    draft: HistoryDraft | null = null,
  ) => {
    actionLockRef.current = false
    retryRef.current = retry
    if (mountedRef.current) {
      setAction(failedAction)
      setActionLoading(false)
      setActionError(message)
      setFailedDraft(draft === null ? null : cloneDraft(draft))
      setRetryState(retry)
    }
  }, [])

  const setCurrentImportReport = useCallback((report: HistoryImportExecutionReport) => {
    importReportRef.current = report
    if (mountedRef.current) setImportReport(report)
  }, [])

  const upsertSaved = useCallback((saved: MedicalHistoryRecord, replacedId?: string) => {
    history.updateItems((items) => reconcileRecord(items, saved, replacedId))
  }, [history.updateItems])

  const performCreate = useCallback(async (
    originalDraft: HistoryDraft,
    retryClientId?: string,
  ): Promise<MedicalHistoryRecord | null> => {
    if (actionLockRef.current) return null
    const draft = cloneDraft(originalDraft)
    const built = buildMedicalHistory(
      { ...draft, source: 'user_entered', archived: false },
      draft.date ?? null,
    )
    if ('error' in built) {
      failAction('create', built.error, null, draft)
      return null
    }
    if (!beginAction('create')) return null

    const clientId = retryClientId ?? newClientId()
    try {
      const response = await records.create<MedicalHistoryData>('medical_history', {
        clientId,
        date: built.date,
        data: built.data,
      }, { care: true })
      const saved = parseSavedHistory(response)
      upsertSaved(saved)
      finishAction()
      if (saved.source === 'user_entered') {
        bus.react('motivational', { line: MEDICAL_HISTORY_CREATED_REACTION_LINE })
      }
      return saved
    } catch {
      failAction('create', MEDICAL_HISTORY_ACTION_ERRORS.create, {
        action: 'create',
        draft,
        clientId,
      }, draft)
      return null
    }
  }, [beginAction, bus, failAction, finishAction, upsertSaved])

  const create = useCallback(
    (draft: HistoryDraft) => performCreate(draft),
    [performCreate],
  )

  const performUpdate = useCallback(async (
    originalRecord: MedicalHistoryRecord,
    originalDraft: HistoryDraft,
  ): Promise<MedicalHistoryRecord | null> => {
    if (actionLockRef.current) return null
    const record = cloneRecord(originalRecord)
    const draft = cloneDraft(originalDraft)
    const built = buildUpdatedHistory(record, draft)
    if ('error' in built) {
      failAction('update', built.error, null, draft)
      return null
    }
    if (!beginAction('update')) return null

    try {
      const response = await records.update<MedicalHistoryData>('medical_history', record.id, {
        date: built.date,
        data: built.data,
      }, { care: true })
      const saved = parseSavedHistory(response)
      upsertSaved(saved, record.id)
      finishAction()
      return saved
    } catch {
      failAction('update', MEDICAL_HISTORY_ACTION_ERRORS.update, {
        action: 'update',
        record,
        draft,
      }, draft)
      return null
    }
  }, [beginAction, failAction, finishAction, upsertSaved])

  const update = useCallback(
    (record: MedicalHistoryRecord, draft: HistoryDraft) => performUpdate(record, draft),
    [performUpdate],
  )

  const performArchiveChange = useCallback(async (
    originalRecord: MedicalHistoryRecord,
    archived: boolean,
  ): Promise<boolean> => {
    if (actionLockRef.current) return false
    const record = cloneRecord(originalRecord)
    const nextAction: 'archive' | 'restore' = archived ? 'archive' : 'restore'
    const built = buildMedicalHistory(
      { ...dataFromRecord(record), archived },
      record.date,
    )
    if ('error' in built) {
      failAction(nextAction, built.error, null)
      return false
    }
    if (!beginAction(nextAction)) return false

    try {
      const response = await records.update<MedicalHistoryData>('medical_history', record.id, {
        date: built.date,
        data: built.data,
      }, { care: true })
      const saved = parseSavedHistory(response)
      upsertSaved(saved, record.id)
      finishAction()
      return true
    } catch {
      failAction(nextAction, MEDICAL_HISTORY_ACTION_ERRORS[nextAction], {
        action: nextAction,
        record,
      })
      return false
    }
  }, [beginAction, failAction, finishAction, upsertSaved])

  const archive = useCallback(
    (record: MedicalHistoryRecord) => performArchiveChange(record, true),
    [performArchiveChange],
  )
  const restore = useCallback(
    (record: MedicalHistoryRecord) => performArchiveChange(record, false),
    [performArchiveChange],
  )

  const performRemove = useCallback(async (
    originalRecord: MedicalHistoryRecord,
  ): Promise<boolean> => {
    const record = cloneRecord(originalRecord)
    if (!beginAction('delete')) return false

    try {
      await records.remove('medical_history', record.id)
      history.updateItems((items) => items.filter((item) => item.id !== record.id))
      finishAction()
      return true
    } catch {
      failAction('delete', MEDICAL_HISTORY_ACTION_ERRORS.delete, {
        action: 'delete',
        record,
      })
      return false
    }
  }, [beginAction, failAction, finishAction, history.updateItems])

  // Confirmation deliberately belongs to the dialog/page. The hook never calls this on its own.
  const remove = useCallback(
    (record: MedicalHistoryRecord) => performRemove(record),
    [performRemove],
  )

  const executeImportCandidate = useCallback(async (
    candidate: HistoryImportCandidate,
  ): Promise<ImportCandidateResult> => {
    const primaryResponse = await records.create<MedicalHistoryData>('medical_history', {
      clientId: candidate.clientId,
      date: candidate.date,
      data: candidate.data,
    }, { care: true })
    const primary = resolveHistoryImportResponse(candidate, primaryResponse, 'primary')

    if (primary.outcome === 'skipped') return { outcome: 'skipped' }
    if (primary.outcome === 'matched') {
      const record = parseSavedHistory(primary.record)
      upsertSaved(record)
      return { outcome: 'created', record }
    }

    const retryResponse = await records.create<MedicalHistoryData>('medical_history', {
      clientId: primary.clientId,
      date: candidate.date,
      data: candidate.data,
    }, { care: true })
    const retry = resolveHistoryImportResponse(candidate, retryResponse, 'retry')
    if (retry.outcome !== 'matched') return { outcome: 'skipped' }

    const record = parseSavedHistory(retry.record)
    upsertSaved(record)
    return { outcome: 'created', record }
  }, [upsertSaved])

  const performImport = useCallback(async (
    candidates: readonly HistoryImportCandidate[],
    initialReport: HistoryImportExecutionReport,
  ): Promise<HistoryImportExecutionReport> => {
    if (!beginAction('import')) return importReportRef.current ?? initialReport

    // The candidate list and counts are a snapshot of one explicit import action. A retry resumes
    // this suffix instead of re-planning completed entries or newly changed profile values.
    importRetryRef.current = null
    let report = { ...initialReport }
    setCurrentImportReport(report)

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index]
      try {
        const result = await executeImportCandidate(candidate)
        report = {
          ...report,
          created: report.created + (result.outcome === 'created' ? 1 : 0),
          skipped: report.skipped + (result.outcome === 'skipped' ? 1 : 0),
          incomplete: report.incomplete - 1,
        }
        setCurrentImportReport(report)
      } catch {
        importRetryRef.current = {
          candidates: candidates.slice(index),
          report: { ...report },
        }
        setCurrentImportReport(report)
        failAction('import', MEDICAL_HISTORY_ACTION_ERRORS.import, { action: 'import' })
        return report
      }
    }

    importRetryRef.current = null
    finishAction()
    return report
  }, [
    beginAction,
    executeImportCandidate,
    failAction,
    finishAction,
    setCurrentImportReport,
  ])

  const importProfile = useCallback(async (): Promise<HistoryImportExecutionReport> => {
    if (actionLockRef.current) return importReportRef.current ?? emptyImportReport()

    const plan = planHistoryImport({
      conditions: profile.conditions,
      allergies: profile.allergies,
    }, history.getItems())
    const report: HistoryImportExecutionReport = {
      created: 0,
      matched: plan.matched.length,
      skipped: plan.skipped.length,
      invalid: plan.invalid.length,
      incomplete: plan.created.length,
    }
    return performImport(plan.created, report)
  }, [
    history.getItems,
    performImport,
    profile.allergies,
    profile.conditions,
  ])

  const retryAction = useCallback(async (): Promise<boolean> => {
    const retry = retryRef.current
    if (retry === null || actionLockRef.current) return false

    if (retry.action === 'create') {
      return (await performCreate(retry.draft, retry.clientId)) !== null
    }
    if (retry.action === 'update') {
      return (await performUpdate(retry.record, retry.draft)) !== null
    }
    if (retry.action === 'archive') return performArchiveChange(retry.record, true)
    if (retry.action === 'restore') return performArchiveChange(retry.record, false)
    if (retry.action === 'delete') return performRemove(retry.record)

    const importRetry = importRetryRef.current
    if (importRetry === null) return false
    return (await performImport(importRetry.candidates, importRetry.report)).incomplete === 0
  }, [performArchiveChange, performCreate, performImport, performRemove, performUpdate])

  const clearActionError = useCallback(() => {
    if (mountedRef.current) setActionError(null)
  }, [])

  return {
    items: history.items,
    filtered,
    timeline,
    categories,
    summaries,
    related,
    loading: history.loading,
    error: history.error,
    reload: history.reload,
    relatedLoading:
      relatedLoadingBySection.labs ||
      relatedLoadingBySection.appointments ||
      relatedLoadingBySection.notes,
    relatedLoadingBySection,
    relatedErrors,
    reloadRelated,
    actionLoading,
    action,
    actionError,
    failedDraft,
    retryState,
    importReport,
    clearActionError,
    retryAction,
    create,
    update,
    archive,
    restore,
    remove,
    importProfile,
  }
}
