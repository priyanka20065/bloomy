import { useId } from 'react'
import type { MedicineSummaries } from '../../lib/hooks/useMedicines'
import type { AdherenceSummary } from '../../lib/medicines'
import { Card } from '../ui/Card'

interface AdherenceSummaryCardsProps {
  /** Pass `useMedicines().summaries` unchanged. Nothing is recomputed here. */
  summaries: MedicineSummaries
}

interface AdherenceSummaryCardProps {
  summary: AdherenceSummary
  accentClassName: string
}

/** Minimum elapsed routine times before a percentage is shown (matches the pure projection). */
const PERCENTAGE_MIN_DENOMINATOR = 3

const routineTimeCount = (count: number): string =>
  `${count} routine ${count === 1 ? 'time' : 'times'}`

interface CountRow {
  key: 'taken' | 'skipped' | 'unlogged'
  label: string
  value: number
}

function AdherenceSummaryCard({ summary, accentClassName }: AdherenceSummaryCardProps) {
  const headingId = useId()
  const descriptionId = useId()
  const title = `Last ${summary.days} days`
  const rows: CountRow[] = [
    { key: 'taken', label: 'Taken', value: summary.taken },
    { key: 'skipped', label: 'Skipped', value: summary.skipped },
    { key: 'unlogged', label: 'Not logged', value: summary.unlogged },
  ]

  return (
    <Card
      as="section"
      variant="soft"
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      data-testid={`adherence-summary-${summary.days}`}
      className="min-w-0 overflow-hidden !p-space-md sm:!p-space-lg"
    >
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-space-sm">
        <div className="min-w-0">
          <h3 id={headingId} className="break-words font-headline-md text-headline-md text-on-surface">
            {title}
          </h3>
          <p
            id={descriptionId}
            className="mt-1 break-words font-body-sm text-body-sm text-on-surface-variant"
          >
            Scheduled routine times that have passed in this period, from your own logs.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 font-label-md text-label-md text-on-surface ${accentClassName}`}
        >
          {routineTimeCount(summary.elapsed)} passed
        </span>
      </header>

      <dl className="m-0 mt-space-md grid min-w-0 grid-cols-1 gap-space-sm min-[360px]:grid-cols-3">
        {rows.map((row) => (
          <div
            key={row.key}
            data-testid={`adherence-${summary.days}-${row.key}`}
            className="flex min-w-0 flex-col gap-1 rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3"
          >
            <dt className="break-words font-body-sm text-body-sm text-on-surface-variant">{row.label}</dt>
            <dd className="m-0 font-title-md text-title-md text-on-surface">{row.value}</dd>
          </div>
        ))}
      </dl>

      {summary.percentage !== null && summary.elapsed >= PERCENTAGE_MIN_DENOMINATOR ? (
        <p
          data-testid={`adherence-${summary.days}-percentage`}
          className="mt-space-md break-words font-body-md text-body-md text-on-surface"
        >
          <span className="font-title-md text-title-md">{summary.percentage}%</span> of{' '}
          {routineTimeCount(summary.elapsed)} marked Taken
        </p>
      ) : (
        <p className="mt-space-md break-words font-body-sm text-body-sm text-on-surface-variant">
          {summary.elapsed === 0
            ? 'No scheduled routine times have passed in this period yet.'
            : `A percentage appears once at least ${PERCENTAGE_MIN_DENOMINATOR} routine times have passed in this period.`}
        </p>
      )}
    </Card>
  )
}

/** Responsive 7-day and 30-day factual logging summaries rendered from `useMedicines().summaries`. */
export function AdherenceSummaryCards({ summaries }: AdherenceSummaryCardsProps) {
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} data-testid="adherence-summary-cards" className="min-w-0">
      <h2 id={headingId} className="break-words font-headline-md text-headline-md text-on-surface">
        Logging summary
      </h2>
      <p className="mt-1 break-words font-body-sm text-body-sm text-on-surface-variant">
        Factual counts from your personal logging of scheduled routine times. Percentage = Taken ÷ routine
        times passed × 100, rounded. As-needed entries are not counted. These numbers only describe what you
        logged; follow your prescription or product label and your clinician&apos;s advice.
      </p>
      <div className="mt-space-md grid min-w-0 grid-cols-1 gap-space-md md:grid-cols-2">
        <AdherenceSummaryCard summary={summaries.seven} accentClassName="bg-sage" />
        <AdherenceSummaryCard summary={summaries.thirty} accentClassName="bg-lavender" />
      </div>
    </section>
  )
}
