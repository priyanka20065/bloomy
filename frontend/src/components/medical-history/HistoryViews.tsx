import {
  groupMedicalCategories,
  sortMedicalTimeline,
  type MedicalHistoryRecord,
} from '../../lib/medicalHistory'
import { EmptyState } from '../ui'
import {
  HistoryRecordCard,
  type HistoryRecordActions,
} from './HistoryRecordCard'
import { HISTORY_KIND_LABELS } from './historyPresentation'

export type HistoryViewMode = 'timeline' | 'category'

export interface HistoryViewSwitchProps {
  value: HistoryViewMode
  controls: string
  onChange(view: HistoryViewMode): void
}

/** Two native pressed buttons keep view selection independent from filter changes. */
export function HistoryViewSwitch({ value, controls, onChange }: HistoryViewSwitchProps) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">View entries as</legend>
      <div className="flex flex-wrap gap-2">
        {([
          ['timeline', 'Timeline'],
          ['category', 'Category'],
        ] as const).map(([view, label]) => {
          const selected = value === view
          return (
            <button
              key={view}
              type="button"
              aria-pressed={selected}
              aria-controls={controls}
              className={`min-h-11 rounded-full px-space-lg font-label-lg text-label-lg focus:shadow-ring focus:outline-none ${
                selected
                  ? 'bg-primary-container text-on-primary-container shadow-glow-sm'
                  : 'border border-hairline bg-surface-container-lowest text-on-surface-variant'
              }`}
              onClick={() => onChange(view)}
            >
              {label}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

interface HistoryProjectionProps extends HistoryRecordActions {
  items: readonly MedicalHistoryRecord[]
  busyRecordId?: string | null
}

const cards = (
  items: readonly MedicalHistoryRecord[],
  actions: HistoryRecordActions,
  busyRecordId: string | null,
) => items.map((record) => (
  <li key={record.id} className="min-w-0">
    <HistoryRecordCard
      record={record}
      busy={busyRecordId === record.id}
      {...actions}
    />
  </li>
))

/** Exact dates, year-only entries, then undated entries in deterministic newest-first order. */
export function HistoryTimeline({
  items,
  busyRecordId = null,
  ...actions
}: HistoryProjectionProps) {
  const ordered = sortMedicalTimeline(items)
  if (ordered.length === 0) {
    return (
      <EmptyState
        bunny={false}
        title="No history entries match"
        description="Try changing or clearing a search filter."
      />
    )
  }

  return (
    <section aria-labelledby="medical-history-timeline-heading" className="min-w-0">
      <h3 id="medical-history-timeline-heading" className="mb-space-sm font-headline-md text-headline-md text-on-surface">
        Timeline
      </h3>
      <ol className="flex min-w-0 flex-col gap-space-md">
        {cards(ordered, actions, busyRecordId)}
      </ol>
    </section>
  )
}

/** Contract-ordered groups. Archived records remain available in Timeline, not Categories. */
export function HistoryCategoryView({
  items,
  busyRecordId = null,
  ...actions
}: HistoryProjectionProps) {
  const categories = groupMedicalCategories(items)
  if (categories.size === 0) {
    const archivedOnly = items.length > 0 && items.every((item) => item.archived)
    return (
      <EmptyState
        bunny={false}
        title={archivedOnly ? 'Archived entries use Timeline view' : 'No history entries match'}
        description={archivedOnly
          ? 'Choose Timeline to review or restore archived entries.'
          : 'Try changing or clearing a search filter.'}
      />
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-space-lg">
      {[...categories.entries()].map(([kind, entries]) => (
        <section key={kind} aria-labelledby={`medical-history-category-${kind}`} className="min-w-0">
          <div className="mb-space-sm flex flex-wrap items-baseline justify-between gap-2">
            <h3 id={`medical-history-category-${kind}`} className="font-headline-md text-headline-md text-on-surface">
              {HISTORY_KIND_LABELS[kind]}
            </h3>
            <p className="font-label-md text-label-md text-secondary">
              {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
            </p>
          </div>
          <ul className="flex min-w-0 flex-col gap-space-md">
            {cards(entries, actions, busyRecordId)}
          </ul>
        </section>
      ))}
    </div>
  )
}
