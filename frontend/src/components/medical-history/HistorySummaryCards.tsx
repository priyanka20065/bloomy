import { useId } from 'react'
import {
  historySummaries,
  type HistorySource,
  type HistoryStatus,
  type MedicalHistoryRecord,
} from '../../lib/medicalHistory'
import { Card } from '../ui/Card'

interface HistorySummaryCardsProps {
  items: readonly MedicalHistoryRecord[]
}

interface ProjectedSummaryCardProps {
  entries: readonly MedicalHistoryRecord[]
  title: string
  description: string
  emptyTitle: string
  emptyDescription: string
  accentClassName: string
}

const SOURCE_LABELS: Record<HistorySource, string> = {
  user_entered: 'User-entered information',
  profile_import: 'Profile-imported information',
}

const STATUS_LABELS: Record<HistoryStatus, string> = {
  active: 'Active',
  resolved: 'Resolved',
  ongoing: 'Ongoing',
  unknown: 'Unknown',
}

/** Shared fragment id for summary links and the corresponding record rendered on this page. */
export const medicalHistoryRecordAnchorId = (recordId: string): string =>
  `medical-history-record-${recordId}`

const entryCount = (count: number): string => `${count} ${count === 1 ? 'entry' : 'entries'}`

function ProjectedSummaryCard({
  entries,
  title,
  description,
  emptyTitle,
  emptyDescription,
  accentClassName,
}: ProjectedSummaryCardProps) {
  const headingId = useId()
  const descriptionId = useId()

  return (
    <Card
      as="section"
      variant="soft"
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      className="min-w-0 overflow-hidden !p-space-md sm:!p-space-lg"
    >
      <header className="flex min-w-0 items-start justify-between gap-space-sm">
        <div className="min-w-0">
          <h3 id={headingId} className="break-words font-headline-md text-headline-md text-on-surface">
            {title}
          </h3>
          <p
            id={descriptionId}
            className="mt-1 break-words font-body-sm text-body-sm text-on-surface-variant"
          >
            {description}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 font-label-md text-label-md text-on-surface ${accentClassName}`}
        >
          {entryCount(entries.length)}
        </span>
      </header>

      {entries.length === 0 ? (
        <div className="mt-space-md rounded-2xl border border-dashed border-outline-variant bg-surface-container-lowest/70 p-space-md">
          <p className="font-title-md text-title-md text-on-surface">{emptyTitle}</p>
          <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
            {emptyDescription}
          </p>
        </div>
      ) : (
        <ul className="m-0 mt-space-md flex min-w-0 list-none flex-col gap-space-sm p-0">
          {entries.map((entry) => {
            const source = SOURCE_LABELS[entry.source]
            const status = entry.status ? STATUS_LABELS[entry.status] : 'Not provided'

            return (
              <li key={entry.id} className="min-w-0">
                <a
                  href={`#${medicalHistoryRecordAnchorId(entry.id)}`}
                  aria-label={`${entry.title}. Source: ${source}. Status: ${status}. View this entry on this page.`}
                  className="flex min-h-11 min-w-0 flex-col justify-center gap-1 rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 text-left transition-colors hover:border-primary-container hover:bg-blush/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none"
                >
                  <span className="break-words font-title-md text-title-md text-on-surface">
                    {entry.title}
                  </span>
                  <span className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 font-body-sm text-body-sm text-on-surface-variant">
                    <span className="break-words">Source: {source}</span>
                    <span aria-hidden="true">·</span>
                    <span>Status: {status}</span>
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

/** Non-archived condition entries whose user-entered status is active or ongoing. */
export function ActiveConditionsSummaryCard({ items }: HistorySummaryCardsProps) {
  const entries = historySummaries(items).activeConditions

  return (
    <ProjectedSummaryCard
      entries={entries}
      title="Active Conditions"
      description="User-entered or profile-imported entries marked active or ongoing."
      emptyTitle="No active condition entries"
      emptyDescription="No non-archived condition entries are currently marked active or ongoing."
      accentClassName="bg-sage"
    />
  )
}

/** Every non-archived allergy entry, regardless of its user-entered status. */
export function AllergiesSummaryCard({ items }: HistorySummaryCardsProps) {
  const entries = historySummaries(items).allergies

  return (
    <ProjectedSummaryCard
      entries={entries}
      title="Allergies"
      description="User-entered or profile-imported allergy entries in this organizer."
      emptyTitle="No allergy entries"
      emptyDescription="No non-archived allergy entries appear in this organizer."
      accentClassName="bg-lavender"
    />
  )
}

/** Responsive summary pair derived only from the pure Medical History projections. */
export function HistorySummaryCards({ items }: HistorySummaryCardsProps) {
  return (
    <div
      data-testid="medical-history-summary-cards"
      className="grid min-w-0 grid-cols-1 gap-space-md md:grid-cols-2"
    >
      <ActiveConditionsSummaryCard items={items} />
      <AllergiesSummaryCard items={items} />
    </div>
  )
}
