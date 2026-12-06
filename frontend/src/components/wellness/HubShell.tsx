import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Accent } from '../ui/accents'
import { Card } from '../ui/Card'
import { ErrorState, LoadingState } from '../ui/States'
import { Icon } from '../ui/Icon'
import { SectionHeader } from '../ui/SectionHeader'
import type { Hub } from '../../lib/wellness'
import { HubDisclaimer } from './InfoCards'

export interface Stat {
  label: string
  value: string
}

/** Title, disclaimer and the header summary card shared by both hubs. */
export function HubHeader({ hub, title, intro, icon, accent, stats, children }: { hub: Hub; title: string; intro: string; icon: string; accent: Accent; stats: Stat[]; children?: ReactNode }) {
  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">{title}</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">{intro}</p>
      </div>
      <Card className="flex flex-col gap-space-md !rounded-xl !p-space-lg" aria-label={`${title} summary`}>
        <SectionHeader icon={icon} accent={accent} title="At a glance" className="!mb-0" />
        <dl className="grid grid-cols-2 gap-space-sm sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col rounded-2xl bg-surface-container-low p-3">
              <dt className="font-label-sm text-label-sm text-secondary">{s.label}</dt>
              <dd className="font-title-md text-title-md font-bold text-on-surface">{s.value}</dd>
            </div>
          ))}
        </dl>
        {children}
        <HubDisclaimer hub={hub} />
      </Card>
    </>
  )
}

export function HubStatus({ loading, error, onRetry, what }: { loading: boolean; error: string | null; onRetry: () => void; what: string }) {
  if (error) return <ErrorState message={`Could not load your ${what}. ${error}`} onRetry={onRetry} />
  if (loading) return <LoadingState message={`Opening your ${what}...`} />
  return null
}

export function HubLink({ to, icon, children }: { to: string; icon: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 font-label-lg text-label-lg font-bold text-primary hover:underline">
      <Icon name={icon} className="text-[17px]" />
      {children}
    </Link>
  )
}
