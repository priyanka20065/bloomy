import { useId } from 'react'
import {
  HISTORY_KINDS,
  HISTORY_STATUSES,
  type HistoryKind,
  type HistoryQuery,
  type HistoryStatus,
} from '../../lib/medicalHistory'
import { HISTORY_KIND_LABELS, HISTORY_STATUS_LABELS } from './historyPresentation'

const CONTROL_CLASS =
  'h-[52px] min-w-0 w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none'

export interface HistoryFiltersProps {
  query: HistoryQuery
  availableTags: readonly string[]
  onChange(query: HistoryQuery): void
}

/** Native search and select controls for the complete Medical History query contract. */
export function HistoryFilters({ query, availableTags, onChange }: HistoryFiltersProps) {
  const id = useId()
  const update = <Key extends keyof HistoryQuery>(key: Key, value: HistoryQuery[Key]) => {
    onChange({ ...query, [key]: value })
  }
  const hasSelection =
    query.text.length > 0 ||
    query.kind !== null ||
    query.status !== null ||
    query.archived !== null ||
    query.tag !== null

  return (
    <fieldset className="min-w-0 rounded-3xl bg-surface-container-low p-space-md">
      <legend className="px-1 font-headline-sm text-headline-sm text-on-surface">
        Find history entries
      </legend>
      <div className="mt-space-sm grid min-w-0 grid-cols-1 gap-space-sm sm:grid-cols-2 xl:grid-cols-5">
        <label className="min-w-0 sm:col-span-2 xl:col-span-1" htmlFor={`${id}-search`}>
          <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
            Search
          </span>
          <input
            id={`${id}-search`}
            type="search"
            value={query.text}
            placeholder="Title, clinician, place, notes, or tag"
            autoComplete="off"
            className={CONTROL_CLASS}
            onChange={(event) => update('text', event.target.value)}
          />
        </label>

        <label className="min-w-0" htmlFor={`${id}-kind`}>
          <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Kind</span>
          <select
            id={`${id}-kind`}
            value={query.kind ?? ''}
            className={CONTROL_CLASS}
            onChange={(event) => update('kind', event.target.value === '' ? null : event.target.value as HistoryKind)}
          >
            <option value="">All kinds</option>
            {HISTORY_KINDS.map((kind) => (
              <option key={kind} value={kind}>{HISTORY_KIND_LABELS[kind]}</option>
            ))}
          </select>
        </label>

        <label className="min-w-0" htmlFor={`${id}-status`}>
          <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Status</span>
          <select
            id={`${id}-status`}
            value={query.status ?? ''}
            className={CONTROL_CLASS}
            onChange={(event) => update('status', event.target.value === '' ? null : event.target.value as HistoryStatus)}
          >
            <option value="">All statuses</option>
            {HISTORY_STATUSES.map((status) => (
              <option key={status} value={status}>{HISTORY_STATUS_LABELS[status]}</option>
            ))}
          </select>
        </label>

        <label className="min-w-0" htmlFor={`${id}-archive`}>
          <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Archive</span>
          <select
            id={`${id}-archive`}
            value={query.archived === null ? 'all' : query.archived ? 'archived' : 'current'}
            className={CONTROL_CLASS}
            onChange={(event) => {
              const value = event.target.value
              update('archived', value === 'all' ? null : value === 'archived')
            }}
          >
            <option value="all">Current and archived</option>
            <option value="current">Current only</option>
            <option value="archived">Archived only</option>
          </select>
        </label>

        <label className="min-w-0" htmlFor={`${id}-tag`}>
          <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Tag</span>
          <select
            id={`${id}-tag`}
            value={query.tag ?? ''}
            className={CONTROL_CLASS}
            onChange={(event) => update('tag', event.target.value || null)}
          >
            <option value="">All tags</option>
            {availableTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
          </select>
        </label>
      </div>

      <div className="mt-space-sm flex justify-end">
        <button
          type="button"
          disabled={!hasSelection}
          className="min-h-11 rounded-full border border-primary-container bg-surface-container-lowest px-space-md font-label-lg text-label-lg text-secondary focus:shadow-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => onChange({ text: '', kind: null, status: null, archived: null, tag: null })}
        >
          Clear filters
        </button>
      </div>
    </fieldset>
  )
}
