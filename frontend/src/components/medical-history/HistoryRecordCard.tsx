import type { MedicalHistoryRecord } from '../../lib/medicalHistory'
import { Card } from '../ui'
import { HistorySourceLabel } from './HistorySourceLabel'
import { medicalHistoryRecordAnchorId } from './HistorySummaryCards'
import {
  HISTORY_KIND_LABELS,
  HISTORY_STATUS_LABELS,
  historyDateLabel,
} from './historyPresentation'

export interface HistoryRecordActions {
  onEdit(record: MedicalHistoryRecord): void
  onArchive(record: MedicalHistoryRecord): void
  onRestore(record: MedicalHistoryRecord): void
  /** Opens the explicit confirmation flow; this component never deletes directly. */
  onRequestDelete(record: MedicalHistoryRecord): void
}

export interface HistoryRecordCardProps extends HistoryRecordActions {
  record: MedicalHistoryRecord
  busy?: boolean
}

const ACTION_CLASS =
  'min-h-11 rounded-full px-space-md font-label-lg text-label-lg focus:shadow-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

/** Responsive stacked representation used by both Timeline and Category views. */
export function HistoryRecordCard({
  record,
  busy = false,
  onEdit,
  onArchive,
  onRestore,
  onRequestDelete,
}: HistoryRecordCardProps) {
  const dateLabel = historyDateLabel(record)
  const statusLabel = record.status === undefined
    ? 'Status not recorded'
    : HISTORY_STATUS_LABELS[record.status]

  return (
    <Card
      as="article"
      id={medicalHistoryRecordAnchorId(record.id)}
      data-history-id={record.id}
      aria-busy={busy || undefined}
      className="min-w-0 scroll-mt-24 overflow-hidden"
    >
      <div className="flex min-w-0 flex-col gap-space-sm">
        <div className="flex min-w-0 flex-col gap-space-sm sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="font-label-md text-label-md text-secondary">{dateLabel}</p>
            <h4 className="mt-1 break-words font-headline-sm text-headline-sm text-on-surface">
              {record.title}
            </h4>
          </div>
          <div className="flex flex-wrap gap-2" aria-label="Entry classification">
            <span className="rounded-full bg-primary-fixed px-3 py-1 font-label-md text-label-md text-on-primary-fixed-variant">
              {HISTORY_KIND_LABELS[record.kind]}
            </span>
            <span className="rounded-full bg-secondary-fixed px-3 py-1 font-label-md text-label-md text-on-secondary-fixed-variant">
              {statusLabel}
            </span>
            <HistorySourceLabel source={record.source} />
            {record.archived && (
              <span className="rounded-full bg-surface-container-highest px-3 py-1 font-label-md text-label-md text-on-surface-variant">
                Archived
              </span>
            )}
          </div>
        </div>

        {(record.clinician || record.place) && (
          <dl className="grid min-w-0 grid-cols-1 gap-space-sm rounded-2xl bg-surface-container-low p-space-sm sm:grid-cols-2">
            {record.clinician && (
              <div className="min-w-0">
                <dt className="font-label-md text-label-md text-secondary">Clinician entered</dt>
                <dd className="break-words font-body-md text-body-md text-on-surface">{record.clinician}</dd>
              </div>
            )}
            {record.place && (
              <div className="min-w-0">
                <dt className="font-label-md text-label-md text-secondary">Place entered</dt>
                <dd className="break-words font-body-md text-body-md text-on-surface">{record.place}</dd>
              </div>
            )}
          </dl>
        )}

        {record.kind === 'allergy' && (record.severity || record.reaction) && (
          <dl className="grid min-w-0 grid-cols-1 gap-space-sm sm:grid-cols-2">
            {record.severity && (
              <div className="min-w-0">
                <dt className="font-label-md text-label-md text-secondary">Severity entered</dt>
                <dd className="break-words font-body-md text-body-md capitalize text-on-surface">{record.severity}</dd>
              </div>
            )}
            {record.reaction && (
              <div className="min-w-0">
                <dt className="font-label-md text-label-md text-secondary">Reaction entered</dt>
                <dd className="whitespace-pre-wrap break-words font-body-md text-body-md text-on-surface">{record.reaction}</dd>
              </div>
            )}
          </dl>
        )}

        {record.notes && (
          <div className="min-w-0">
            <p className="font-label-md text-label-md text-secondary">Notes entered</p>
            <p className="mt-1 whitespace-pre-wrap break-words font-body-md text-body-md text-on-surface-variant">
              {record.notes}
            </p>
          </div>
        )}

        {(record.tags?.length ?? 0) > 0 && (
          <ul className="flex min-w-0 flex-wrap gap-2" aria-label="Tags">
            {record.tags!.map((tag) => (
              <li key={tag} className="max-w-full break-words rounded-full bg-tertiary-fixed px-3 py-1 font-label-md text-label-md text-on-tertiary-fixed-variant">
                {tag}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap gap-2 border-t border-hairline pt-space-sm" aria-label={`Actions for ${record.title}`}>
          <button
            type="button"
            disabled={busy}
            className={`${ACTION_CLASS} bg-primary-container text-on-primary-container`}
            aria-label={`Edit ${record.title}`}
            onClick={() => onEdit(record)}
          >
            Edit
          </button>
          <button
            type="button"
            disabled={busy}
            className={`${ACTION_CLASS} border border-primary-container bg-surface-container-lowest text-secondary`}
            aria-label={`${record.archived ? 'Restore' : 'Archive'} ${record.title}`}
            onClick={() => record.archived ? onRestore(record) : onArchive(record)}
          >
            {record.archived ? 'Restore' : 'Archive'}
          </button>
          <button
            type="button"
            disabled={busy}
            className={`${ACTION_CLASS} border border-error bg-surface-container-lowest text-error`}
            aria-label={`Delete ${record.title}`}
            onClick={() => onRequestDelete(record)}
          >
            Delete
          </button>
        </div>
      </div>
    </Card>
  )
}
