import type { AppointmentFull } from './appointments'
import type { ConditionId } from './conditions'
import { compareLocalDays, localDay, parseLocalDate } from './careTime'
import type { RecordView } from './records'
import { labTest, type LabData } from './wellness'

export const HISTORY_KINDS = [
  'condition',
  'allergy',
  'procedure',
  'surgery',
  'hospitalization',
  'vaccination',
  'injury',
  'family_history',
  'other',
] as const
export type HistoryKind = (typeof HISTORY_KINDS)[number]

export const HISTORY_STATUSES = ['active', 'resolved', 'ongoing', 'unknown'] as const
export type HistoryStatus = (typeof HISTORY_STATUSES)[number]

export const HISTORY_SOURCES = ['user_entered', 'profile_import'] as const
export type HistorySource = (typeof HISTORY_SOURCES)[number]

export const ALLERGY_SEVERITIES = ['mild', 'moderate', 'severe', 'unknown'] as const
export type AllergySeverity = (typeof ALLERGY_SEVERITIES)[number]

export const HISTORY_LIMITS = {
  title: 160,
  clinician: 120,
  place: 200,
  notes: 5000,
  tags: 12,
  tag: 30,
  reaction: 1000,
  yearMin: 1000,
} as const

export type ISODate = `${number}-${number}-${number}`

/** The documented `data` payload of a `medical_history` record. */
export interface MedicalHistoryData {
  kind: HistoryKind
  title: string
  status?: HistoryStatus
  year?: number
  dateUncertain?: boolean
  clinician?: string
  place?: string
  notes?: string
  tags?: string[]
  archived: boolean
  source: HistorySource
  reaction?: string
  severity?: AllergySeverity
}

/** Flattened history item used by Medical History projections and components. */
export interface MedicalHistoryRecord extends MedicalHistoryData {
  id: string
  date: ISODate | null
  clientId: string | null
  createdAt: string
  updatedAt: string
}

/** Record API representation before a hook flattens its `data` payload. */
export interface MedicalHistoryView extends Omit<RecordView<MedicalHistoryData>, 'type' | 'date'> {
  type: 'medical_history'
  date: ISODate | null
}

export type MedicalHistoryRecordView = MedicalHistoryView

/** Editable values. Omitted source and archived values use safe new-record defaults. */
export type HistoryDraft = Partial<MedicalHistoryData> & { date?: string | null }

/** Search and conjunctive filters used by Medical History projections. `null` means no filter. */
export interface HistoryQuery {
  text: string
  kind: HistoryKind | null
  status: HistoryStatus | null
  archived: boolean | null
  tag: string | null
}

export interface HistorySummaries {
  activeConditions: MedicalHistoryRecord[]
  allergies: MedicalHistoryRecord[]
}

/** Existing health-note payload consumed only for read-only related-record projection. */
export interface RelatedHealthNoteData extends Record<string, unknown> {
  hub?: string
  title?: string
  body?: string
}

/** Existing Record API views that Medical History may reference without copying. */
export type RelatedHealthRecordView =
  | RecordView<LabData>
  | RecordView<AppointmentFull>
  | RecordView<RelatedHealthNoteData>

export type RelatedHealthRecordType = 'lab_result' | 'appointment' | 'health_note'
export type RelatedHealthSection = 'labs' | 'appointments' | 'notes'

export const RELATED_HEALTH_ROUTES = {
  labs: '/health/fatty-liver-hub',
  appointments: '/life/appointments',
  pcosNotes: '/health/pcos-hub',
  liverNotes: '/health/fatty-liver-hub',
  healthNotesFallback: '/health',
} as const

export type RelatedHealthRoute = (typeof RELATED_HEALTH_ROUTES)[keyof typeof RELATED_HEALTH_ROUTES]

/**
 * Condition hub route to the condition whose hub it opens. Links to a hub the user did not choose
 * fall back to `RELATED_HEALTH_ROUTES.healthNotesFallback` (/health) so no hub is exposed.
 */
const HUB_ROUTE_CONDITION: Readonly<Record<string, ConditionId>> = {
  [RELATED_HEALTH_ROUTES.pcosNotes]: 'pcos',
  [RELATED_HEALTH_ROUTES.liverNotes]: 'liver',
}

/** The route a related link may open for a profile that chose `chosen`: hub routes need their condition. */
export function relatedRouteFor(route: RelatedHealthRoute, chosen: readonly ConditionId[]): RelatedHealthRoute {
  const condition = HUB_ROUTE_CONDITION[route]
  return condition && !chosen.includes(condition) ? RELATED_HEALTH_ROUTES.healthNotesFallback : route
}

/** A display-only reference. It intentionally contains no source payload or write operation. */
export interface RelatedHealthLink {
  readonly recordId: string
  readonly recordType: RelatedHealthRecordType
  readonly section: RelatedHealthSection
  readonly label: string
  readonly date: ISODate
  readonly to: RelatedHealthRoute
}

export type HistoryImportKind = Extract<HistoryKind, 'condition' | 'allergy'>
export type HistoryImportProfileField = 'conditions' | 'allergies'

/** Read-only profile subset consumed by non-destructive History import planning. */
export interface HistoryImportProfile {
  readonly conditions?: readonly unknown[]
  readonly allergies?: readonly unknown[]
}

interface HistoryImportSourceEntry {
  profileField: HistoryImportProfileField
  sourceIndex: number
  kind: HistoryImportKind
}

/** A valid source entry eligible for one deterministic create attempt. */
export interface HistoryImportCandidate extends HistoryImportSourceEntry {
  title: string
  normalizedTitle: string
  date: null
  data: MedicalHistoryData
  canonicalInput: string
  clientId: string
  retryClientId: string
}

/** A distinct profile entry already represented by an active or archived History record. */
export interface HistoryImportMatch extends HistoryImportSourceEntry {
  title: string
  normalizedTitle: string
  recordId: string
  reason: 'existing_record'
}

export interface HistoryImportSkipped extends HistoryImportSourceEntry {
  title: string
  normalizedTitle: string
  reason: 'duplicate_profile_entry'
}

export type HistoryImportInvalidReason = 'not_text' | 'blank' | 'too_long'

export interface HistoryImportInvalid extends HistoryImportSourceEntry {
  value: unknown
  reason: HistoryImportInvalidReason
  message: string
}

export interface HistoryImportReport {
  created: number
  matched: number
  skipped: number
  invalid: number
}

/**
 * Every source entry appears in exactly one array. `created` contains planned creates;
 * the planner itself performs no writes.
 */
export interface HistoryImportPlan {
  created: HistoryImportCandidate[]
  matched: HistoryImportMatch[]
  skipped: HistoryImportSkipped[]
  invalid: HistoryImportInvalid[]
  report: HistoryImportReport
}

export type HistoryImportAttempt = 'primary' | 'retry'
export type HistoryImportResolution<T> =
  | { outcome: 'matched'; record: T }
  | { outcome: 'retry'; clientId: string }
  | { outcome: 'skipped'; reason: 'collision' }

export type BuildResult<T> = { data: T; date: ISODate | null } | { error: string }

const includes = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)

const present = (value: unknown): boolean => value !== undefined && value !== null

const textLimitError = (field: string, limit: number): BuildResult<never> => ({
  error: `${field} must be at most ${limit} characters`,
})

/**
 * Validates and canonicalizes a Medical History draft for the Record API.
 * Generated output contains only contract fields and makes no claim about clinical confirmation.
 */
export function buildMedicalHistory(
  input: Partial<MedicalHistoryData>,
  date: string | null,
  now: Date = new Date(),
): BuildResult<MedicalHistoryData> {
  const rawKind: unknown = input.kind
  if (!includes(HISTORY_KINDS, rawKind)) {
    return { error: `kind must be one of: ${HISTORY_KINDS.join(', ')}` }
  }

  const rawTitle: unknown = input.title
  if (typeof rawTitle !== 'string') return { error: 'title is required and must be text' }
  const title = rawTitle.trim()
  if (!title) return { error: 'title is required' }
  if (title.length > HISTORY_LIMITS.title) return textLimitError('title', HISTORY_LIMITS.title)

  const rawStatus: unknown = input.status
  if (present(rawStatus) && !includes(HISTORY_STATUSES, rawStatus)) {
    return { error: `status must be one of: ${HISTORY_STATUSES.join(', ')}` }
  }

  const today = localDay(now)
  const currentYear = parseLocalDate(today)!.year
  const hasDate = date !== null && date !== undefined
  let recordDate: ISODate | null = null
  if (hasDate) {
    if (typeof date !== 'string' || parseLocalDate(date) === null) {
      return { error: 'date must be a valid date in YYYY-MM-DD format' }
    }
    if (compareLocalDays(date, today) > 0) return { error: 'date cannot be after the current Local Day' }
    recordDate = date as ISODate
  }

  const rawYear: unknown = input.year
  const hasYear = present(rawYear)
  if (hasYear) {
    if (
      typeof rawYear !== 'number' ||
      !Number.isInteger(rawYear) ||
      rawYear < HISTORY_LIMITS.yearMin ||
      rawYear > currentYear
    ) {
      return {
        error: `year must be a whole number from ${HISTORY_LIMITS.yearMin} through ${currentYear}`,
      }
    }
    if (recordDate !== null) return { error: 'year cannot be used with date' }
  }

  const rawDateUncertain: unknown = input.dateUncertain
  if (present(rawDateUncertain) && typeof rawDateUncertain !== 'boolean') {
    return { error: 'dateUncertain must be true or false' }
  }
  if (rawDateUncertain === true && recordDate === null && !hasYear) {
    return { error: 'dateUncertain requires date or year' }
  }

  const data: MedicalHistoryData = {
    kind: rawKind,
    title,
    archived: false,
    source: 'user_entered',
  }

  if (present(rawStatus)) data.status = rawStatus as HistoryStatus
  if (hasYear) data.year = rawYear as number
  if (present(rawDateUncertain)) data.dateUncertain = rawDateUncertain as boolean

  for (const [field, limit] of [
    ['clinician', HISTORY_LIMITS.clinician],
    ['place', HISTORY_LIMITS.place],
  ] as const) {
    const value: unknown = input[field]
    if (!present(value)) continue
    if (typeof value !== 'string') return { error: `${field} must be text` }
    const trimmed = value.trim()
    if (trimmed.length > limit) return textLimitError(field, limit)
    data[field] = trimmed
  }

  const rawNotes: unknown = input.notes
  if (present(rawNotes)) {
    if (typeof rawNotes !== 'string') return { error: 'notes must be text' }
    if (rawNotes.length > HISTORY_LIMITS.notes) return textLimitError('notes', HISTORY_LIMITS.notes)
    data.notes = rawNotes
  }

  const rawTags: unknown = input.tags
  if (present(rawTags)) {
    if (!Array.isArray(rawTags)) return { error: 'tags must be a list' }
    if (rawTags.length > HISTORY_LIMITS.tags) {
      return { error: `tags can contain at most ${HISTORY_LIMITS.tags} entries` }
    }

    const tags: string[] = []
    const seen = new Set<string>()
    for (const rawTag of rawTags) {
      if (typeof rawTag !== 'string') return { error: 'tags entries must be text' }
      const tag = rawTag.trim()
      if (!tag || tag.length > HISTORY_LIMITS.tag) {
        return { error: `tags entries must be 1 to ${HISTORY_LIMITS.tag} characters` }
      }
      if (seen.has(tag)) return { error: 'tags must contain unique entries' }
      seen.add(tag)
      tags.push(tag)
    }
    data.tags = tags
  }

  const rawArchived: unknown = input.archived
  if (rawArchived !== undefined) {
    if (typeof rawArchived !== 'boolean') return { error: 'archived must be true or false' }
    data.archived = rawArchived
  }

  const rawSource: unknown = input.source
  if (rawSource !== undefined) {
    if (!includes(HISTORY_SOURCES, rawSource)) {
      return { error: `source must be one of: ${HISTORY_SOURCES.join(', ')}` }
    }
    data.source = rawSource
  }

  const rawReaction: unknown = input.reaction
  const rawSeverity: unknown = input.severity
  if (rawKind !== 'allergy') {
    if (rawReaction !== undefined) return { error: 'reaction is only allowed when kind is allergy' }
    if (rawSeverity !== undefined) return { error: 'severity is only allowed when kind is allergy' }
    return { data, date: recordDate }
  }

  if (present(rawReaction)) {
    if (typeof rawReaction !== 'string') return { error: 'reaction must be text' }
    if (rawReaction.length > HISTORY_LIMITS.reaction) {
      return textLimitError('reaction', HISTORY_LIMITS.reaction)
    }
    data.reaction = rawReaction
  }

  if (present(rawSeverity)) {
    if (!includes(ALLERGY_SEVERITIES, rawSeverity)) {
      return { error: `severity must be one of: ${ALLERGY_SEVERITIES.join(', ')}` }
    }
    data.severity = rawSeverity
  }

  return { data, date: recordDate }
}

const compareAscending = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const compareDescending = (left: string, right: string): number =>
  left < right ? 1 : left > right ? -1 : 0

const timelineYear = (item: MedicalHistoryRecord): number | null => {
  if (item.date !== null) return Number(item.date.slice(0, 4))
  return item.year ?? null
}

/**
 * Applies every selected filter and case-insensitive text search while retaining input order.
 * The exact tag filter deliberately remains case-sensitive because tags are canonical UI values.
 */
export function filterMedicalHistory(
  items: readonly MedicalHistoryRecord[],
  query: HistoryQuery,
): MedicalHistoryRecord[] {
  const text = (query.text ?? '').trim().toLowerCase()

  return items.filter((item) => {
    if (query.kind != null && item.kind !== query.kind) return false
    if (query.status != null && item.status !== query.status) return false
    if (query.archived != null && item.archived !== query.archived) return false
    if (query.tag != null && !(item.tags ?? []).includes(query.tag)) return false
    if (!text) return true

    return [
      item.title,
      item.clinician ?? '',
      item.place ?? '',
      item.notes ?? '',
      ...(item.tags ?? []),
    ].some((value) => value.toLowerCase().includes(text))
  })
}

/**
 * Returns a new newest-first timeline. Exact dates and year-only records share a year bucket;
 * exact dates precede year-only records in that year. Undated records come last.
 */
export function sortMedicalTimeline(
  items: readonly MedicalHistoryRecord[],
): MedicalHistoryRecord[] {
  return [...items].sort((left, right) => {
    const leftYear = timelineYear(left)
    const rightYear = timelineYear(right)

    if (leftYear === null || rightYear === null) {
      if (leftYear === null && rightYear !== null) return 1
      if (leftYear !== null && rightYear === null) return -1
    } else {
      if (leftYear !== rightYear) return rightYear - leftYear

      const leftHasExactDate = left.date !== null
      const rightHasExactDate = right.date !== null
      if (leftHasExactDate !== rightHasExactDate) return leftHasExactDate ? -1 : 1
      if (left.date !== null && right.date !== null) {
        const dateOrder = compareDescending(left.date, right.date)
        if (dateOrder !== 0) return dateOrder
      }
    }

    return (
      compareDescending(left.createdAt, right.createdAt) ||
      compareAscending(left.id, right.id)
    )
  })
}

/** Groups non-archived records by kind in contract order, with timeline ordering inside each group. */
export function groupMedicalCategories(
  items: readonly MedicalHistoryRecord[],
): ReadonlyMap<HistoryKind, readonly MedicalHistoryRecord[]> {
  const buckets = new Map<HistoryKind, MedicalHistoryRecord[]>()
  for (const item of sortMedicalTimeline(items.filter((candidate) => !candidate.archived))) {
    const bucket = buckets.get(item.kind)
    if (bucket) bucket.push(item)
    else buckets.set(item.kind, [item])
  }

  const ordered = new Map<HistoryKind, readonly MedicalHistoryRecord[]>()
  for (const kind of HISTORY_KINDS) {
    const bucket = buckets.get(kind)
    if (bucket) ordered.set(kind, bucket)
  }
  return ordered
}

/** Computes the two non-archived Medical History summary projections without changing input order. */
export function historySummaries(items: readonly MedicalHistoryRecord[]): HistorySummaries {
  return {
    activeConditions: items.filter(
      (item) =>
        !item.archived &&
        item.kind === 'condition' &&
        (item.status === 'active' || item.status === 'ongoing'),
    ),
    allergies: items.filter((item) => !item.archived && item.kind === 'allergy'),
  }
}

const relatedObjectValue = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const relatedDisplayText = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text || null
}

const relatedTypeOrder: Record<RelatedHealthRecordType, number> = {
  lab_result: 0,
  appointment: 1,
  health_note: 2,
}

/**
 * Converts one existing related RecordView into a display-only owner link.
 * Malformed and unsupported rows are excluded instead of being repaired or copied.
 */
export function projectRelatedHealthRecord(record: unknown): RelatedHealthLink | null {
  const view = relatedObjectValue(record)
  if (!view) return null

  const recordId = relatedDisplayText(view.id)
  const dateValue = view.date
  const data = relatedObjectValue(view.data)
  if (!recordId || typeof dateValue !== 'string' || parseLocalDate(dateValue) === null || !data) {
    return null
  }
  const date = dateValue as ISODate

  if (view.type === 'lab_result') {
    const testId = relatedDisplayText(data.test)
    const test = testId ? labTest(testId) : undefined
    const value = data.value
    const unit = relatedDisplayText(data.unit)
    if (!test || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !unit) {
      return null
    }
    return {
      recordId,
      recordType: 'lab_result',
      section: 'labs',
      label: `${test.label} lab result`,
      date,
      to: RELATED_HEALTH_ROUTES.labs,
    }
  }

  if (view.type === 'appointment') {
    const doctor = relatedDisplayText(data.doctor)
    const time = data.time
    if (
      !doctor ||
      (time !== undefined &&
        (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))
    ) {
      return null
    }
    return {
      recordId,
      recordType: 'appointment',
      section: 'appointments',
      label: `Appointment with ${doctor}`,
      date,
      to: RELATED_HEALTH_ROUTES.appointments,
    }
  }

  if (view.type === 'health_note') {
    const title = relatedDisplayText(data.title)
    const body = relatedDisplayText(data.body)
    if (!title || !body) return null

    const to = data.hub === 'pcos'
      ? RELATED_HEALTH_ROUTES.pcosNotes
      : data.hub === 'liver'
        ? RELATED_HEALTH_ROUTES.liverNotes
        : RELATED_HEALTH_ROUTES.healthNotesFallback
    return {
      recordId,
      recordType: 'health_note',
      section: 'notes',
      label: title,
      date,
      to,
    }
  }

  return null
}

const compareRelatedHealthLinks = (left: RelatedHealthLink, right: RelatedHealthLink): number =>
  compareDescending(left.date, right.date) ||
  relatedTypeOrder[left.recordType] - relatedTypeOrder[right.recordType] ||
  compareAscending(left.label.toLowerCase(), right.label.toLowerCase()) ||
  compareAscending(left.label, right.label) ||
  compareAscending(left.recordId, right.recordId)

/**
 * Projects valid related rows newest-first with deterministic ties and one link per source type/id.
 * The returned links contain no Medical History payload and no write or copy action.
 */
export function projectRelatedHealthRecords(
  records: readonly unknown[],
): RelatedHealthLink[] {
  const projected: RelatedHealthLink[] = []
  for (const record of records) {
    const link = projectRelatedHealthRecord(record)
    if (link) projected.push(link)
  }
  projected.sort(compareRelatedHealthLinks)

  const seen = new Set<string>()
  return projected.filter((link) => {
    const key = `${link.recordType}\0${link.recordId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Maximum length retained for deterministic legacy-import client ids. */
export const HISTORY_IMPORT_CLIENT_ID_LIMIT = 64 as const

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

/** Builds the bounded primary key from kind and the title's Normalized_Name. */
export function historyImportClientId(kind: HistoryImportKind, title: string): string {
  return `care-hi:${kind}:${fnv1a32(normalizeName(title))}`
}

/** Canonical full create input used only to derive the deterministic retry suffix. */
export function canonicalHistoryImportInput(data: MedicalHistoryData): string {
  return JSON.stringify({ type: 'medical_history', date: null, data })
}

/** Appends the one allowed deterministic collision suffix and enforces the import bound. */
export function historyImportRetryClientId(
  primaryClientId: string,
  canonicalInput: string,
): string {
  const clientId = `${primaryClientId}:${fnv1a32(`retry\0${canonicalInput}`)}`
  if (clientId.length > HISTORY_IMPORT_CLIENT_ID_LIMIT) {
    throw new RangeError(
      `History import clientId must be at most ${HISTORY_IMPORT_CLIENT_ID_LIMIT} characters`,
    )
  }
  return clientId
}

const importData = (kind: HistoryImportKind, title: string): MedicalHistoryData => {
  if (kind === 'allergy') {
    return {
      kind,
      title,
      status: 'unknown',
      archived: false,
      source: 'profile_import',
      severity: 'unknown',
    }
  }

  return {
    kind,
    title,
    status: 'unknown',
    archived: false,
    source: 'profile_import',
  }
}

const importKey = (kind: HistoryImportKind, normalizedTitle: string): string =>
  `${kind}\0${normalizedTitle}`

const isImportKind = (kind: HistoryKind): kind is HistoryImportKind =>
  kind === 'condition' || kind === 'allergy'

const existingImportMatches = (
  existing: readonly MedicalHistoryRecord[],
): ReadonlyMap<string, MedicalHistoryRecord> => {
  const matches = new Map<string, MedicalHistoryRecord>()
  for (const record of existing) {
    if (!isImportKind(record.kind) || typeof record.title !== 'string') continue
    const normalizedTitle = normalizeName(record.title)
    if (!normalizedTitle) continue
    const key = importKey(record.kind, normalizedTitle)
    if (!matches.has(key)) matches.set(key, record)
  }
  return matches
}

/**
 * Plans profile condition/allergy imports without changing either source array or existing records.
 * The first valid display spelling wins within each kind; the same title may exist once per kind.
 */
export function planHistoryImport(
  profile: HistoryImportProfile,
  existing: readonly MedicalHistoryRecord[],
): HistoryImportPlan {
  const created: HistoryImportCandidate[] = []
  const matched: HistoryImportMatch[] = []
  const skipped: HistoryImportSkipped[] = []
  const invalid: HistoryImportInvalid[] = []
  const seenProfileEntries = new Set<string>()
  const existingMatches = existingImportMatches(existing)

  const groups = [
    { profileField: 'conditions', kind: 'condition', values: profile?.conditions },
    { profileField: 'allergies', kind: 'allergy', values: profile?.allergies },
  ] as const

  for (const { profileField, kind, values } of groups) {
    if (!Array.isArray(values)) continue

    for (let sourceIndex = 0; sourceIndex < values.length; sourceIndex += 1) {
      const value: unknown = values[sourceIndex]
      const source = { profileField, sourceIndex, kind }

      if (typeof value !== 'string') {
        invalid.push({
          ...source,
          value,
          reason: 'not_text',
          message: `${profileField}[${sourceIndex}] must be text`,
        })
        continue
      }

      const title = value.trim()
      if (!title) {
        invalid.push({
          ...source,
          value,
          reason: 'blank',
          message: `${profileField}[${sourceIndex}] must not be blank`,
        })
        continue
      }
      if (title.length > HISTORY_LIMITS.title) {
        invalid.push({
          ...source,
          value,
          reason: 'too_long',
          message: `${profileField}[${sourceIndex}] must be at most ${HISTORY_LIMITS.title} characters`,
        })
        continue
      }

      const normalizedTitle = normalizeName(title)
      const key = importKey(kind, normalizedTitle)
      if (seenProfileEntries.has(key)) {
        skipped.push({
          ...source,
          title,
          normalizedTitle,
          reason: 'duplicate_profile_entry',
        })
        continue
      }
      seenProfileEntries.add(key)

      const existingRecord = existingMatches.get(key)
      if (existingRecord) {
        matched.push({
          ...source,
          title,
          normalizedTitle,
          recordId: existingRecord.id,
          reason: 'existing_record',
        })
        continue
      }

      const data = importData(kind, title)
      const canonicalInput = canonicalHistoryImportInput(data)
      const clientId = historyImportClientId(kind, normalizedTitle)
      const retryClientId = historyImportRetryClientId(clientId, canonicalInput)
      created.push({
        ...source,
        title,
        normalizedTitle,
        date: null,
        data,
        canonicalInput,
        clientId,
        retryClientId,
      })
    }
  }

  return {
    created,
    matched,
    skipped,
    invalid,
    report: {
      created: created.length,
      matched: matched.length,
      skipped: skipped.length,
      invalid: invalid.length,
    },
  }
}

const objectValue = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

/** Verifies the type, kind, and Normalized_Name of an idempotent Record API response. */
export function historyImportResponseMatches(
  candidate: HistoryImportCandidate,
  response: unknown,
): boolean {
  const record = objectValue(response)
  if (record?.type !== 'medical_history') return false
  const data = objectValue(record.data)
  return data?.kind === candidate.kind &&
    typeof data.title === 'string' &&
    normalizeName(data.title) === candidate.normalizedTitle
}

/**
 * Resolves one create response without ever returning an update action. A primary mismatch gets
 * exactly one deterministic retry; a retry mismatch is a terminal collision skip.
 */
export function resolveHistoryImportResponse<T>(
  candidate: HistoryImportCandidate,
  response: T,
  attempt: HistoryImportAttempt,
): HistoryImportResolution<T> {
  if (historyImportResponseMatches(candidate, response)) {
    return { outcome: 'matched', record: response }
  }
  if (attempt === 'primary') {
    return { outcome: 'retry', clientId: candidate.retryClientId }
  }
  return { outcome: 'skipped', reason: 'collision' }
}
