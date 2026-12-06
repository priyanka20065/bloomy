import { useId, type Ref } from 'react'
import { cn } from '../../lib/cn'
import type { Medicine, MedicineKind } from '../../lib/medicines'
import { Card } from '../ui/Card'

const KIND_LABEL: Record<MedicineKind, string> = {
  medicine: 'Medicine',
  supplement: 'Supplement',
}

const MUTED = 'break-words font-body-sm text-body-sm text-on-surface-variant'
const ACTION = cn(
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-primary-container px-4 font-label-lg text-label-lg text-on-surface',
  'hover:bg-surface-container-low aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
)
const RETRY_ACTION = cn(
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-error px-4 font-label-lg text-label-lg text-on-error-container',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error',
)

/** Factual schedule label: stored routine times or as-needed. It never describes an amount. */
export function scheduleLabel(medicine: Medicine): string {
  if (medicine.scheduleMode === 'as_needed') return 'As needed'
  const times = medicine.times ?? []
  return times.length === 0 ? 'Scheduled' : `Stored routine times: ${times.join(', ')}`
}

/** Selector value for one card control, so a page can return focus to it after a dialog closes. */
export const medicineActionKey = (action: 'archive' | 'restore' | 'delete', medicineId: string) =>
  `${action}:${medicineId}`

/** A failed write for one card. The card stays and offers a quiet retry. */
export interface MedicineCardFailure {
  medicineId: string
  message: string
  onRetry(): void
}

export interface MedicineListProps {
  title: string
  description: string
  emptyText: string
  medicines: readonly Medicine[]
  onEdit(medicine: Medicine): void
  onArchive?(medicine: Medicine): void
  onRestore?(medicine: Medicine): void
  /** Opens the confirmation. The list never deletes on its own. */
  onDelete?(medicine: Medicine): void
  failure?: MedicineCardFailure | null
  /** The section heading, focusable for focus return after a card leaves this list. */
  headingRef?: Ref<HTMLHeadingElement>
  /** Locks the card controls while another medicine write runs. */
  disabled?: boolean
  className?: string
}

/** Active or archived medicine names with edit, archive or restore, and delete controls. */
export function MedicineList({
  title,
  description,
  emptyText,
  medicines,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
  failure = null,
  headingRef,
  disabled = false,
  className,
}: MedicineListProps) {
  const uid = useId()
  const titleId = `${uid}-title`

  const action = (label: string, name: string, run: (() => void) | undefined, key?: string) =>
    run && (
      <button
        type="button"
        className={ACTION}
        aria-label={`${label} ${name}`}
        aria-disabled={disabled || undefined}
        data-medicine-action={key}
        onClick={() => {
          if (!disabled) run()
        }}
      >
        {label}
      </button>
    )

  return (
    <Card aria-labelledby={titleId} className={cn('flex min-w-0 flex-col gap-4 !p-space-md sm:!p-space-lg', className)}>
      <div className="min-w-0">
        <h2
          ref={headingRef}
          id={titleId}
          tabIndex={-1}
          className="break-words font-headline-sm text-headline-sm text-on-surface focus:outline-none"
        >
          {title}
        </h2>
        <p className={cn('mt-1', MUTED)}>{description}</p>
      </div>
      {medicines.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-primary-container bg-surface-container-low/60 px-4 py-4 font-body-md text-body-md text-on-surface-variant">
          {emptyText}
        </p>
      ) : (
        <ul aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2.5">
          {medicines.map((medicine) => {
            const failed = failure?.medicineId === medicine.id ? failure : null
            const errorId = `${uid}-${medicine.id}-error`
            const archived = medicine.status === 'archived'
            return (
              <li
                key={medicine.id}
                data-medicine-id={medicine.id}
                className="flex min-w-0 flex-col gap-3 rounded-2xl bg-surface-container-low px-4 py-3"
              >
                <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="break-words font-title-md text-title-md text-on-surface">{medicine.name}</p>
                    <p className={MUTED}>
                      {KIND_LABEL[medicine.kind]} · {scheduleLabel(medicine)}
                      {archived ? ' · Archived' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {action('Edit', medicine.name, () => onEdit(medicine))}
                    {archived
                      ? action('Restore', medicine.name, onRestore && (() => onRestore(medicine)), medicineActionKey('restore', medicine.id))
                      : action('Archive', medicine.name, onArchive && (() => onArchive(medicine)), medicineActionKey('archive', medicine.id))}
                    {action('Delete', medicine.name, onDelete && (() => onDelete(medicine)), medicineActionKey('delete', medicine.id))}
                  </div>
                </div>
                {failed && (
                  <div className="flex min-w-0 flex-col gap-2 rounded-2xl bg-error-container px-3 py-2 text-on-error-container sm:flex-row sm:items-center sm:justify-between">
                    <p id={errorId} className="min-w-0 break-words font-body-sm text-body-sm">{failed.message}</p>
                    <button
                      type="button"
                      className={RETRY_ACTION}
                      aria-describedby={errorId}
                      aria-disabled={disabled || undefined}
                      onClick={() => {
                        if (!disabled) failed.onRetry()
                      }}
                    >
                      Try again
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
