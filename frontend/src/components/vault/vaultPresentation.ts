import { parseLocalDate } from '../../lib/careTime'
import type { VaultCategory, VaultItem, VaultQuery, VaultSort } from '../../lib/vault'

/** English display labels for the exact `vault_item` category values. */
export const VAULT_CATEGORY_LABELS: Readonly<Record<VaultCategory, string>> = Object.freeze({
  report: 'Report',
  prescription: 'Prescription',
  scan: 'Scan',
  lab: 'Lab result',
  vaccination: 'Vaccination',
  insurance: 'Insurance',
  identity: 'Identity document',
  bill: 'Bill',
  other: 'Other',
})

/** English labels for the four deterministic `filterAndSortVault` sort modes. */
export const VAULT_SORT_LABELS: Readonly<Record<VaultSort, string>> = Object.freeze({
  document_newest: 'Document date, newest first',
  document_oldest: 'Document date, oldest first',
  created_newest: 'Recently added',
  title: 'Title, A to Z',
})

const DOCUMENT_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
})

/**
 * English text for an optional document date. Formatting happens on UTC calendar fields so the
 * displayed day never shifts with the device time zone.
 */
export function vaultDocumentDateLabel(date: string | null): string {
  if (date === null) return 'No document date'
  const parts = parseLocalDate(date)
  if (parts === null) return date

  const calendarDate = new Date(0)
  // setUTCFullYear avoids Date.UTC's special treatment of years 0 through 99.
  calendarDate.setUTCFullYear(parts.year, parts.month - 1, parts.day)
  return DOCUMENT_DATE_FORMAT.format(calendarDate)
}

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

/** Unique tags across the loaded session items, in deterministic case-insensitive order. */
export function availableVaultTags(items: readonly VaultItem[]): string[] {
  const tags = new Set<string>()
  for (const item of items) {
    for (const tag of item.tags ?? []) tags.add(tag)
  }
  return [...tags].sort((left, right) =>
    compareText(left.toLowerCase(), right.toLowerCase()) || compareText(left, right))
}

/** Query values applied by "Clear filters". The selected sort is deliberately kept. */
export function clearedVaultFilters(): Omit<VaultQuery, 'sort'> {
  return {
    text: '',
    categories: [],
    favorite: null,
    archived: null,
    tag: null,
    from: null,
    to: null,
  }
}

/** True when search text or any filter is set. Sort order alone never narrows the projection. */
export function hasActiveVaultFilters(query: VaultQuery): boolean {
  return (
    query.text.length > 0 ||
    query.categories.length > 0 ||
    query.favorite !== null ||
    query.archived !== null ||
    query.tag !== null ||
    query.from !== null ||
    query.to !== null
  )
}
