import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOptionalProfile } from '../auth'
import { localDay, localHHMM, parseLocalDate } from '../careTime'
import {
  attachLogs,
  buildMedicine,
  buildMedicineLog,
  expandSchedule,
  isElapsed,
  normalizeName,
  type DueOccurrence,
  type ISODate,
  type Medicine,
  type MedicineData,
  type MedicineLog,
  type MedicineLogData,
  type MedicineLogStatus,
} from '../medicines'
import { records } from '../records'

export const HOME_MEDICINES_LOAD_ERROR =
  'We could not load your medicines and supplements. Try again.'
export const HOME_MEDICINE_LOGS_LOAD_ERROR =
  'We could not load today’s personal medicine logs. Try again.'
export const HOME_MEDICINE_MARK_ERROR =
  'We could not save this personal medicine log. Your previous log is unchanged. Try again.'
export const HOME_MEDICINE_UNDO_ERROR =
  'We could not undo this personal medicine log. Your previous log is unchanged. Try again.'

export const HOME_MEDICINE_PERSONAL_LOG_NOTICE =
  'Taken and skipped marks are personal logs. They do not confirm that a medicine was medically appropriate.'

export interface HomeMedicinesSetupLink {
  to: '/health/medicines'
  label: 'Set up or import medicines'
}

export const HOME_MEDICINES_SETUP_LINK: Readonly<HomeMedicinesSetupLink> = Object.freeze({
  to: '/health/medicines',
  label: 'Set up or import medicines',
})

export interface HomeMedicineActions {
  markTaken(occurrence: DueOccurrence): Promise<MedicineLog | null>
  markSkipped(occurrence: DueOccurrence): Promise<MedicineLog | null>
  undo(log: MedicineLog): Promise<boolean>
}

interface HomeMedicinesBaseResult {
  /** Valid, server-confirmed structured records. This list is read on every mount. */
  medicines: Medicine[]
  /** Today's structured logs. Legacy `med_log` records are never requested. */
  logs: MedicineLog[]
  /** Today's scheduled occurrences with their newest matching structured log attached. */
  today: DueOccurrence[]

  loading: boolean
  medicinesLoading: boolean
  logsLoading: boolean
  error: string | null
  medicinesError: string | null
  logsError: string | null
  reload(): Promise<void>

  actionLoading: boolean
  actionError: string | null
  clearActionError(): void
  personalLogNotice: typeof HOME_MEDICINE_PERSONAL_LOG_NOTICE
}

export interface LegacyHomeMedicinesResult extends HomeMedicinesBaseResult {
  mode: 'legacy'
  effectiveStructuredMode: false
  /** First display spelling for each distinct Normalized_Name in the profile. */
  legacyNames: string[]
  setupLink: Readonly<HomeMedicinesSetupLink>
  /** Legacy fallback is read-only. No record write function is exposed in this mode. */
  actions: null
  structuredEmpty: false
}

export interface StructuredHomeMedicinesResult extends HomeMedicinesBaseResult {
  mode: 'structured'
  effectiveStructuredMode: true
  /** Profile names stop being a routine source as soon as structured mode is effective. */
  legacyNames: []
  setupLink: null
  actions: HomeMedicineActions
  /** True after a successful medicine read confirms that no structured record remains. */
  structuredEmpty: boolean
}

export type UseHomeMedicinesResult =
  | LegacyHomeMedicinesResult
  | StructuredHomeMedicinesResult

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

const flattenMedicineLogs = (
  response: unknown,
  date: ISODate,
  now: Date,
): MedicineLog[] => {
  if (!Array.isArray(response)) throw new TypeError('medicine_log list must be an array')

  const parsed: MedicineLog[] = []
  for (const row of response) {
    if (!isObject(row) || row.type !== 'medicine_log' || !isUuid(row.id)) continue
    if (typeof row.clientId !== 'string' || row.clientId.length === 0 || !isObject(row.data)) {
      continue
    }
    if (row.date !== date || parseLocalDate(row.date) === null) continue

    const createdAt = normalizedInstant(row.createdAt)
    const updatedAt = normalizedInstant(row.updatedAt)
    if (!createdAt || !updatedAt) continue

    const built = buildMedicineLog(row.data as Partial<MedicineLogData>, row.date, now)
    if ('error' in built) continue

    parsed.push({
      ...built.data,
      id: row.id,
      date,
      clientId: row.clientId,
      createdAt,
      updatedAt,
    })
  }

  return reconcileNewestById(parsed)
}

const parseOneMedicineLog = (
  response: unknown,
  date: ISODate,
  now: Date,
): MedicineLog => {
  const parsed = flattenMedicineLogs([response], date, now)
  if (parsed.length !== 1) throw new TypeError('medicine_log response was invalid')
  return parsed[0]
}

/**
 * Returns the first display spelling for each distinct Normalized_Name. The input is never
 * modified, and normalization is used only for comparison so user-entered spelling is retained.
 */
export function distinctLegacyMedicineNames(names: readonly string[]): string[] {
  const distinct: string[] = []
  const seen = new Set<string>()

  for (const value of names) {
    const name = value.trim()
    const normalized = normalizeName(name)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    distinct.push(name)
  }

  return distinct
}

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

const sameLogData = (log: MedicineLog, data: MedicineLogData): boolean =>
  log.medicineId === data.medicineId
  && log.scheduledTime === data.scheduledTime
  && log.status === data.status
  && log.loggedAt === data.loggedAt
  && log.note === data.note

/**
 * Home adapter for the structured medicine source-of-truth boundary.
 *
 * Mounting performs GET requests only: medicines are always read, while today's structured logs
 * are read only after the profile flag or a returned Medicine_Record makes structured mode
 * effective. Profile names remain a read-only fallback and no legacy `med_log` API is used.
 */
export function useHomeMedicines(): UseHomeMedicinesResult {
  const profile = useOptionalProfile()
  const [medicineState, setMedicineState] = useState<ResourceState<Medicine>>({
    items: [],
    loading: true,
    error: null,
  })
  const [logState, setLogState] = useState<ResourceState<MedicineLog>>({
    items: [],
    loading: false,
    error: null,
  })
  const [actionLoading, setActionLoading] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const mountedRef = useRef(false)
  const medicineRequestRef = useRef(0)
  const logRequestRef = useRef(0)
  const actionRef = useRef(false)

  const projectionNow = new Date()
  const todayDate = localDay(projectionNow) as ISODate
  const projectionMinute = `${todayDate}T${localHHMM(projectionNow)}`

  const reloadMedicines = useCallback(async (): Promise<void> => {
    if (!mountedRef.current) return

    const request = medicineRequestRef.current + 1
    medicineRequestRef.current = request
    setMedicineState((current) => ({ ...current, loading: true, error: null }))

    const canCommit = () => mountedRef.current && medicineRequestRef.current === request
    try {
      const response: unknown = await records.list<MedicineData>('medicine')
      const items = flattenMedicines(response)
      if (canCommit()) setMedicineState({ items, loading: false, error: null })
    } catch {
      if (canCommit()) {
        setMedicineState((current) => ({
          ...current,
          loading: false,
          error: HOME_MEDICINES_LOAD_ERROR,
        }))
      }
    }
  }, [])

  const reloadLogs = useCallback(async (): Promise<void> => {
    if (!mountedRef.current) return

    const request = logRequestRef.current + 1
    logRequestRef.current = request
    setLogState((current) => ({ ...current, loading: true, error: null }))

    const canCommit = () => mountedRef.current && logRequestRef.current === request
    try {
      const response: unknown = await records.list<MedicineLogData>('medicine_log', {
        from: todayDate,
        to: todayDate,
      })
      const items = flattenMedicineLogs(response, todayDate, new Date())
      if (canCommit()) setLogState({ items, loading: false, error: null })
    } catch {
      if (canCommit()) {
        setLogState((current) => ({
          ...current,
          loading: false,
          error: HOME_MEDICINE_LOGS_LOAD_ERROR,
        }))
      }
    }
  }, [todayDate])

  const effectiveStructuredMode =
    profile.structuredMedicines === true || medicineState.items.length > 0

  const reload = useCallback(async (): Promise<void> => {
    await reloadMedicines()
    if (effectiveStructuredMode) await reloadLogs()
  }, [effectiveStructuredMode, reloadLogs, reloadMedicines])

  useEffect(() => {
    mountedRef.current = true
    void reloadMedicines()

    return () => {
      mountedRef.current = false
      medicineRequestRef.current += 1
      logRequestRef.current += 1
    }
  }, [reloadMedicines])

  useEffect(() => {
    if (effectiveStructuredMode) {
      void reloadLogs()
      return
    }

    logRequestRef.current += 1
    setLogState({ items: [], loading: false, error: null })
  }, [effectiveStructuredMode, reloadLogs])

  const today = useMemo(() => withOccurrenceState(
    expandSchedule(medicineState.items, todayDate, todayDate),
    logState.items,
    projectionNow,
  ), [logState.items, medicineState.items, projectionMinute, todayDate])

  const clearActionError = useCallback(() => setActionError(null), [])

  const mark = useCallback(async (
    requestedOccurrence: DueOccurrence,
    status: MedicineLogStatus,
  ): Promise<MedicineLog | null> => {
    if (!effectiveStructuredMode || !mountedRef.current || actionRef.current) return null

    const occurrence = today.find((candidate) => candidate.key === requestedOccurrence.key)
    if (!occurrence || occurrence.date !== todayDate) return null

    actionRef.current = true
    setActionLoading(true)
    setActionError(null)

    const now = new Date()
    const existing = occurrence.log
    const built = buildMedicineLog({
      medicineId: occurrence.medicineId,
      scheduledTime: occurrence.time,
      status,
      loggedAt: now.toISOString(),
      ...(existing?.note !== undefined ? { note: existing.note } : {}),
    }, occurrence.date, now)

    if ('error' in built) {
      actionRef.current = false
      if (mountedRef.current) {
        setActionLoading(false)
        setActionError(HOME_MEDICINE_MARK_ERROR)
      }
      return null
    }

    try {
      let response: unknown
      if (existing) {
        response = await records.update<MedicineLogData>('medicine_log', existing.id, {
          date: occurrence.date,
          data: built.data,
        }, { care: true })
      } else {
        response = await records.create<MedicineLogData>('medicine_log', {
          clientId: occurrence.key,
          date: occurrence.date,
          data: built.data,
        }, { care: true })
      }

      let saved = parseOneMedicineLog(response, occurrence.date, new Date())
      if (
        saved.clientId !== occurrence.key
        || saved.medicineId !== occurrence.medicineId
        || saved.scheduledTime !== occurrence.time
      ) {
        throw new TypeError('medicine_log response did not match the occurrence')
      }

      // A POST retry can return the prior idempotent row. Apply the latest explicit mark by id.
      if (!existing && !sameLogData(saved, built.data)) {
        const desired = buildMedicineLog({
          ...built.data,
          ...(saved.note !== undefined ? { note: saved.note } : {}),
        }, occurrence.date, now)
        if ('error' in desired) throw new TypeError('medicine_log retry data was invalid')

        const updated = await records.update<MedicineLogData>('medicine_log', saved.id, {
          date: occurrence.date,
          data: desired.data,
        }, { care: true })
        saved = parseOneMedicineLog(updated, occurrence.date, new Date())
        if (
          saved.clientId !== occurrence.key
          || saved.medicineId !== occurrence.medicineId
          || saved.scheduledTime !== occurrence.time
          || !sameLogData(saved, desired.data)
        ) {
          throw new TypeError('medicine_log update did not match the occurrence')
        }
      } else if (!sameLogData(saved, built.data)) {
        throw new TypeError('medicine_log update did not preserve the requested state')
      }

      if (mountedRef.current) {
        setLogState((current) => ({
          ...current,
          items: [
            saved,
            ...current.items.filter((item) =>
              item.id !== saved.id && item.clientId !== saved.clientId),
          ],
          error: null,
        }))
      }
      return saved
    } catch {
      if (mountedRef.current) setActionError(HOME_MEDICINE_MARK_ERROR)
      return null
    } finally {
      actionRef.current = false
      if (mountedRef.current) setActionLoading(false)
    }
  }, [effectiveStructuredMode, today, todayDate])

  const markTaken = useCallback(
    (occurrence: DueOccurrence) => mark(occurrence, 'taken'),
    [mark],
  )
  const markSkipped = useCallback(
    (occurrence: DueOccurrence) => mark(occurrence, 'skipped'),
    [mark],
  )

  const undo = useCallback(async (requestedLog: MedicineLog): Promise<boolean> => {
    if (!effectiveStructuredMode || !mountedRef.current || actionRef.current) return false

    const log = logState.items.find((candidate) => candidate.id === requestedLog.id)
    const isTodayOccurrenceLog = log !== undefined
      && log.date === todayDate
      && today.some((occurrence) => occurrence.log?.id === log.id)
    if (!log || !isTodayOccurrenceLog) return false

    actionRef.current = true
    setActionLoading(true)
    setActionError(null)
    try {
      await records.remove('medicine_log', log.id)
      if (mountedRef.current) {
        setLogState((current) => ({
          ...current,
          items: current.items.filter((item) => item.id !== log.id),
          error: null,
        }))
      }
      return true
    } catch {
      if (mountedRef.current) setActionError(HOME_MEDICINE_UNDO_ERROR)
      return false
    } finally {
      actionRef.current = false
      if (mountedRef.current) setActionLoading(false)
    }
  }, [effectiveStructuredMode, logState.items, today, todayDate])

  const actions = useMemo<HomeMedicineActions>(() => ({
    markTaken,
    markSkipped,
    undo,
  }), [markSkipped, markTaken, undo])

  const loading = medicineState.loading
    || (effectiveStructuredMode && logState.loading)
  const logsError = effectiveStructuredMode ? logState.error : null
  const error = medicineState.error ?? logsError
  const base: HomeMedicinesBaseResult = {
    medicines: medicineState.items,
    logs: effectiveStructuredMode ? logState.items : [],
    today: effectiveStructuredMode ? today : [],
    loading,
    medicinesLoading: medicineState.loading,
    logsLoading: effectiveStructuredMode && logState.loading,
    error,
    medicinesError: medicineState.error,
    logsError,
    reload,
    actionLoading,
    actionError,
    clearActionError,
    personalLogNotice: HOME_MEDICINE_PERSONAL_LOG_NOTICE,
  }

  if (!effectiveStructuredMode) {
    return {
      ...base,
      mode: 'legacy',
      effectiveStructuredMode: false,
      legacyNames: distinctLegacyMedicineNames(profile.medicines ?? []),
      setupLink: HOME_MEDICINES_SETUP_LINK,
      actions: null,
      structuredEmpty: false,
    }
  }

  return {
    ...base,
    mode: 'structured',
    effectiveStructuredMode: true,
    legacyNames: [],
    setupLink: null,
    actions,
    structuredEmpty: !medicineState.loading
      && medicineState.error === null
      && medicineState.items.length === 0,
  }
}
