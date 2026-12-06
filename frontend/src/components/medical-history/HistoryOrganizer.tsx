import { useId, useMemo, useState } from 'react'
import {
  filterMedicalHistory,
  groupMedicalCategories,
  sortMedicalTimeline,
  type HistoryQuery,
  type MedicalHistoryRecord,
} from '../../lib/medicalHistory'
import { HistoryFilters } from './HistoryFilters'
import type { HistoryRecordActions } from './HistoryRecordCard'
import {
  HistoryCategoryView,
  HistoryTimeline,
  HistoryViewSwitch,
  type HistoryViewMode,
} from './HistoryViews'
import { availableHistoryTags } from './historyPresentation'

const EMPTY_QUERY: HistoryQuery = {
  text: '',
  kind: null,
  status: null,
  archived: null,
  tag: null,
}

export interface HistoryOrganizerProps extends HistoryRecordActions {
  items: readonly MedicalHistoryRecord[]
  busyRecordId?: string | null
  initialQuery?: HistoryQuery
  initialView?: HistoryViewMode
}

/**
 * Stateful organization surface for task 11.5. Query changes never reset the selected view;
 * both projections reuse the pure deterministic sort/group functions.
 */
export function HistoryOrganizer({
  items,
  busyRecordId = null,
  initialQuery = EMPTY_QUERY,
  initialView = 'timeline',
  ...actions
}: HistoryOrganizerProps) {
  const [query, setQuery] = useState<HistoryQuery>(() => ({ ...initialQuery }))
  const [view, setView] = useState<HistoryViewMode>(initialView)
  const generatedId = useId()
  const resultsId = `${generatedId}-history-results`

  const availableTags = useMemo(() => {
    const tags = availableHistoryTags(items)
    if (query.tag !== null && !tags.includes(query.tag)) return [...tags, query.tag]
    return tags
  }, [items, query.tag])
  const filtered = useMemo(
    () => filterMedicalHistory(items, query),
    [items, query.archived, query.kind, query.status, query.tag, query.text],
  )
  const timeline = useMemo(() => sortMedicalTimeline(filtered), [filtered])
  const categories = useMemo(() => groupMedicalCategories(filtered), [filtered])
  const displayedCount = view === 'timeline'
    ? timeline.length
    : [...categories.values()].reduce((count, entries) => count + entries.length, 0)

  return (
    <section aria-labelledby={`${generatedId}-heading`} className="flex min-w-0 flex-col gap-space-md">
      <h2 id={`${generatedId}-heading`} className="sr-only">Organize medical history entries</h2>
      <HistoryFilters query={query} availableTags={availableTags} onChange={setQuery} />

      <div className="flex min-w-0 flex-col gap-space-sm sm:flex-row sm:items-end sm:justify-between">
        <HistoryViewSwitch value={view} controls={resultsId} onChange={setView} />
        <p className="font-label-lg text-label-lg text-secondary" role="status" aria-live="polite" aria-atomic="true">
          {displayedCount} {displayedCount === 1 ? 'entry' : 'entries'} shown
        </p>
      </div>

      <div id={resultsId} className="min-w-0">
        {view === 'timeline' ? (
          <HistoryTimeline items={timeline} busyRecordId={busyRecordId} {...actions} />
        ) : (
          <HistoryCategoryView items={filtered} busyRecordId={busyRecordId} {...actions} />
        )}
      </div>
    </section>
  )
}
