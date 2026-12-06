import { useId } from 'react'
import { Link } from 'react-router-dom'
import {
  RELATED_HEALTH_ROUTES,
  type RelatedHealthLink,
  type RelatedHealthRoute,
  type RelatedHealthSection,
} from '../../lib/medicalHistory'
import { parseISO } from '../../lib/dates'
import { Card } from '../ui/Card'

export type RelatedHealthLinksBySection = Readonly<
  Record<RelatedHealthSection, readonly RelatedHealthLink[]>
>

export interface RelatedHealthSectionsProps {
  related: RelatedHealthLinksBySection
  loadingBySection?: Readonly<Partial<Record<RelatedHealthSection, boolean>>>
  errors?: Readonly<Partial<Record<RelatedHealthSection, string | null>>>
  onRetry?: (section: RelatedHealthSection) => void
}

interface RelatedSectionDefinition {
  section: RelatedHealthSection
  title: string
  description: string
  emptyText: string
  loadingText: string
}

const RELATED_SECTIONS: readonly RelatedSectionDefinition[] = [
  {
    section: 'labs',
    title: 'Labs',
    description: 'Read-only links to existing lab results in their current Health feature.',
    emptyText: 'No lab result links are available.',
    loadingText: 'Loading lab result links…',
  },
  {
    section: 'appointments',
    title: 'Appointments',
    description: 'Read-only links to visits stored in Appointments.',
    emptyText: 'No appointment links are available.',
    loadingText: 'Loading appointment links…',
  },
  {
    section: 'notes',
    title: 'Health notes',
    description: 'Read-only links to notes stored in their current Health feature.',
    emptyText: 'No health-note links are available.',
    loadingText: 'Loading health-note links…',
  },
] as const

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
})

const formatDate = (date: RelatedHealthLink['date']): string =>
  DATE_FORMAT.format(parseISO(date))

const ownerLabel = (route: RelatedHealthRoute): string => {
  if (route === RELATED_HEALTH_ROUTES.appointments) return 'Appointments'
  if (route === RELATED_HEALTH_ROUTES.pcosNotes) return 'PCOS Health'
  if (route === RELATED_HEALTH_ROUTES.labs) return 'Fatty Liver Health'
  return 'Health'
}

interface RelatedHealthCardProps extends RelatedSectionDefinition {
  links: readonly RelatedHealthLink[]
  loading: boolean
  error: string | null
  onRetry?: (section: RelatedHealthSection) => void
  headingId: string
}

function RelatedHealthCard({
  section,
  links,
  loading,
  error,
  onRetry,
  headingId,
  title,
  description,
  emptyText,
  loadingText,
}: RelatedHealthCardProps) {
  return (
    <Card
      as="section"
      variant="soft"
      aria-labelledby={headingId}
      aria-busy={loading || undefined}
      className="min-w-0 overflow-hidden !p-space-md sm:!p-space-lg"
    >
      <h3 id={headingId} className="break-words font-headline-md text-headline-md text-on-surface">
        {title}
      </h3>
      <p className="mt-1 break-words font-body-sm text-body-sm text-on-surface-variant">
        {description}
      </p>

      {loading && (
        <p className="mt-space-md font-body-sm text-body-sm text-secondary" role="status">
          {loadingText}
        </p>
      )}

      {error && (
        <div
          className="mt-space-md rounded-2xl border border-error/40 bg-error-container p-space-sm text-on-error-container"
          role="status"
          aria-live="polite"
        >
          <p className="break-words font-body-sm text-body-sm">{error}</p>
          {onRetry && (
            <button
              type="button"
              className="mt-space-sm min-h-11 rounded-full border border-error px-space-md font-label-lg text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error"
              aria-label={`Retry ${title.toLowerCase()}`}
              onClick={() => onRetry(section)}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {!loading && !error && links.length === 0 && (
        <p className="mt-space-md rounded-2xl border border-dashed border-outline-variant bg-surface-container-lowest/70 p-space-md font-body-sm text-body-sm text-on-surface-variant">
          {emptyText}
        </p>
      )}

      {links.length > 0 && (
        <ul className="m-0 mt-space-md flex min-w-0 list-none flex-col gap-space-sm p-0">
          {links.map((link) => {
            const owner = ownerLabel(link.to)
            const date = formatDate(link.date)

            return (
              <li key={`${link.recordType}:${link.recordId}`} className="min-w-0">
                <Link
                  to={link.to}
                  aria-label={`${link.label}, ${date}. Open in ${owner}.`}
                  className="flex min-h-11 min-w-0 flex-col justify-center gap-1 rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 transition-colors hover:border-primary-container hover:bg-blush/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none"
                >
                  <span className="break-words font-title-md text-title-md text-on-surface">
                    {link.label}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-space-sm gap-y-1 font-body-sm text-body-sm text-on-surface-variant">
                    <time dateTime={link.date}>{date}</time>
                    <span className="font-label-md text-label-md text-secondary">
                      Open in {owner}
                    </span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

/** Three display-only sections. Links navigate to source owners and expose no copy or edit action. */
export function RelatedHealthSections({
  related,
  loadingBySection = {},
  errors = {},
  onRetry,
}: RelatedHealthSectionsProps) {
  const generatedId = useId()
  const headingId = `${generatedId}-related-health-heading`

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-space-md">
      <div className="min-w-0">
        <h2 id={headingId} className="font-headline-lg text-headline-lg text-on-surface">
          Related health records
        </h2>
        <p className="mt-1 break-words font-body-md text-body-md text-on-surface-variant">
          These are read-only links to existing records. The records stay in their current Bloomly features and are not copied into Medical History.
        </p>
      </div>

      <div
        data-testid="related-health-sections-grid"
        className="grid min-w-0 grid-cols-1 gap-space-md xl:grid-cols-3"
      >
        {RELATED_SECTIONS.map((definition) => (
          <RelatedHealthCard
            {...definition}
            key={definition.section}
            links={related[definition.section]}
            loading={loadingBySection[definition.section] === true}
            error={errors[definition.section] ?? null}
            onRetry={onRetry}
            headingId={`${generatedId}-${definition.section}-heading`}
          />
        ))}
      </div>
    </section>
  )
}
