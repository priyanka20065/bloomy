import { EDUCATION, HUB_DISCLAIMER } from '../../data/education'
import type { Hub, Insight, Recommendation } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { SectionHeader } from '../ui/SectionHeader'
import { Disclaimer } from './Fields'

export function HubDisclaimer({ hub }: { hub: Hub }) {
  return <Disclaimer>{HUB_DISCLAIMER[hub]}</Disclaimer>
}

export function EducationCards({ hub }: { hub: Hub }) {
  return (
    <section aria-label="Learn" className="flex flex-col gap-space-sm">
      <SectionHeader icon="school" accent="mist" title="Good to know" className="!mb-0" />
      <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
        {EDUCATION[hub].map((c) => (
          <Card key={c.id} as="article" className="flex gap-3 !rounded-xl !p-space-md">
            <Icon name={c.icon} className="mt-0.5 shrink-0 text-[22px] text-tertiary" />
            <div>
              <h3 className="font-title-md text-title-md text-on-surface">{c.title}</h3>
              <p className="mt-1 font-body-md text-body-md text-on-surface-variant">{c.body}</p>
            </div>
          </Card>
        ))}
      </div>
    </section>
  )
}

export function RecommendationsCard({ recs, insights }: { recs: Recommendation[]; insights: Insight[] }) {
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Wellness suggestions">
      <SectionHeader icon="spa" accent="sage" title="Gentle ideas for you" />
      <ul className="flex flex-col gap-2">
        {recs.map((r) => (
          <li key={r.id} className="flex items-start gap-2.5 rounded-2xl bg-surface-container-low p-3">
            <Icon name={r.icon} className="mt-0.5 shrink-0 text-[20px] text-tertiary" />
            <span className="font-body-md text-body-md text-on-surface">{r.text}</span>
          </li>
        ))}
      </ul>
      {insights.length > 0 && (
        <>
          <h3 className="mb-2 mt-space-md font-title-md text-title-md text-on-surface">Patterns in your entries</h3>
          <ul className="flex flex-col gap-2">
            {insights.map((i) => (
              <li key={i.id} className="flex items-start gap-2.5 rounded-2xl bg-secondary-fixed/40 p-3">
                <Icon name="insights" className="mt-0.5 shrink-0 text-[20px] text-secondary" />
                <span className="font-body-md text-body-md text-on-surface">{i.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Disclaimer className="mt-3">These are general ideas, not medical advice. Talk to your doctor before changing your routine.</Disclaimer>
    </Card>
  )
}
