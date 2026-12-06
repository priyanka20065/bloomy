import { parseISO } from '../../lib/dates'
import {
  type HistoryKind,
  type HistoryStatus,
  type MedicalHistoryRecord,
} from '../../lib/medicalHistory'

export const HISTORY_KIND_LABELS: Readonly<Record<HistoryKind, string>> = Object.freeze({
  condition: 'Condition',
  allergy: 'Allergy',
  procedure: 'Procedure',
  surgery: 'Surgery',
  hospitalization: 'Hospitalization',
  vaccination: 'Vaccination',
  injury: 'Injury',
  family_history: 'Family history',
  other: 'Other',
})

export const HISTORY_STATUS_LABELS: Readonly<Record<HistoryStatus, string>> = Object.freeze({
  active: 'Active',
  resolved: 'Resolved',
  ongoing: 'Ongoing',
  unknown: 'Unknown',
})

const EXACT_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
})

/** English display text for exact, year-only, and undated History records. */
export function historyDateLabel(item: MedicalHistoryRecord): string {
  let label = 'Date not recorded'
  if (item.date !== null) label = EXACT_DATE_FORMAT.format(parseISO(item.date))
  else if (item.year !== undefined) label = String(item.year)
  return item.dateUncertain === true && (item.date !== null || item.year !== undefined)
    ? `${label} · Date uncertain`
    : label
}

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

/** Unique tags in deterministic case-insensitive display order. */
export function availableHistoryTags(items: readonly MedicalHistoryRecord[]): string[] {
  const tags = new Set<string>()
  for (const item of items) {
    for (const tag of item.tags ?? []) tags.add(tag)
  }
  return [...tags].sort((left, right) =>
    compareText(left.toLowerCase(), right.toLowerCase()) || compareText(left, right))
}
