import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BunnyCharacter } from '../bunny/BunnyCharacter'
import { Card, EmptyState, Icon, PillButton, ProgressBar, ProgressRing, SectionHeader, SpeechBubble, ErrorState, Skeleton, CheckRow } from '../ui'
import { SegmentedBar } from '../ui/ProgressBar'
import { cn } from '../../lib/cn'
import { pickLine } from '../../lib/bunny/lines'
import { useBunnyBus, useBunnySnapshot } from '../../lib/bunny/reactionBus'
import { PHASE_LABEL, phaseWidths, type CycleInfo } from '../../lib/cycle'
import { greeting } from '../../lib/dates'
import { useDailyDoc } from '../../lib/hooks/useDailyDoc'
import { useTodayRecords } from '../../lib/hooks/useTodayRecords'
import { useProfile } from '../../lib/auth'
import { heroReminder } from '../../lib/profile'
import { CHECKLIST_ITEMS, PHASE_TIP, SAMPLE_LIFESTYLE } from '../../data/sample'
import { useChosenConditions } from '../../lib/hooks/useChosenConditions'
import { useCycleFeatures } from '../../lib/hooks/useCycleFeatures'
import { parseMeal, sumMacros, targetsFor } from '../../lib/nutrition'

export interface WaterState {
  total: number
  goal: number
  loading: boolean
  error: string | null
  reload: () => Promise<void>
  addMl: (ml: number) => Promise<unknown>
}

export function HeroCard({ firstName, cycle, water }: { firstName: string; cycle: CycleInfo | null; water: WaterState }) {
  const navigate = useNavigate()
  const { profile } = useProfile()
  const bunnyName = profile.bunnyName ?? 'Bloom'
  // line="host": the reaction line replaces the reminder text in this card's SpeechBubble (6.10).
  const snapshot = useBunnySnapshot()
  return (
    <Card variant="soft" className="overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-primary-container/30 blur-2xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-0 -left-8 h-36 w-36 rounded-full bg-secondary-fixed/35 blur-xl" />
      <div className="relative z-10 flex flex-col gap-space-md">
        <div className="flex items-start gap-3.5">
          {/* 80 px, 96 px from sm (1.6). The sparkle badge is a sibling so it never sits inside the bunny button. */}
          <div className="relative w-20 flex-shrink-0 sm:w-24">
            <BunnyCharacter interactive line="host" entrance="walk-once-per-session" size="100%" />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-1 -right-1 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-surface-container-lowest text-[13px] shadow-sm"
            >
              ✨
            </span>
          </div>
          <SpeechBubble title={`${greeting()}, ${firstName}! 🌷`} tag={cycle ? PHASE_LABEL[cycle.phase] : bunnyName}>
            {bunnyName} says:{' '}
            {snapshot.line ?? (
              <>
                {cycle && (
                  <>
                    You're on <span className="font-title-md font-semibold text-on-surface">Day {cycle.day}</span> of your cycle (estimated).{' '}
                  </>
                )}
                {heroReminder(profile, water.goal)}
              </>
            )}
          </SpeechBubble>
        </div>
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pt-1">
          <PillButton variant="compact" icon="chat_bubble" className="flex-shrink-0" onClick={() => navigate('/buddy')}>
            Talk to Bunny
          </PillButton>
          <PillButton variant="compactWhite" icon="local_florist" className="flex-shrink-0" onClick={() => navigate('/health/mood')}>
            Today's Mood
          </PillButton>
          <PillButton variant="compactPlum" icon="water_drop" className="flex-shrink-0" onClick={() => void water.addMl(250)}>
            +250ml 💧
          </PillButton>
        </div>
      </div>
    </Card>
  )
}

export function CyclePrompt() {
  const navigate = useNavigate()
  return (
    <Card>
      <EmptyState
        title="Add your last period to see your cycle estimate"
        description="Your cycle day and phase are estimates based on what you tell Bloomly. They are not medical advice."
        action={
          <PillButton variant="primary" icon="calendar_month" onClick={() => navigate('/health/period-tracker')}>
            Add last period
          </PillButton>
        }
      />
    </Card>
  )
}

export function CycleCard({ cycle }: { cycle: CycleInfo | null }) {
  if (!cycle) return <CyclePrompt />
  const w = phaseWidths(cycle.cycleLength, cycle.periodLength)
  const tip = PHASE_TIP[cycle.phase]
  const marker = ((cycle.day - 0.5) / cycle.cycleLength) * 100
  const label = (k: keyof typeof w, text: string) => (
    <span className={cn(cycle.phase === k && 'font-bold text-primary')}>{text}{cycle.phase === k && ' (today)'}</span>
  )
  return (
    <Card>
      <SectionHeader
        icon="calendar_month"
        eyebrow="Cycle sanctuary"
        title={`Day ${cycle.day} • ${PHASE_LABEL[cycle.phase]}`}
        right={
          cycle.phase === 'ovulation' ? (
            <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-primary-fixed px-2.5 py-1 font-label-sm text-label-sm text-on-primary-fixed">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
              Est. fertile window
            </span>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-3 rounded-2xl bg-surface-container-low p-4">
        <div className="flex items-center justify-between font-label-md text-label-md text-on-surface-variant">
          {label('menstrual', 'Menstrual')}
          {label('follicular', 'Follicular')}
          {label('ovulation', 'Ovulation')}
          {label('luteal', 'Luteal')}
        </div>
        <SegmentedBar
          label={`Cycle day ${cycle.day} of ${cycle.cycleLength}, estimated`}
          marker={marker}
          segments={[
            { width: w.menstrual, color: 'bg-primary/40' },
            { width: w.follicular, color: 'bg-primary' },
            { width: w.ovulation, color: 'bg-primary-container' },
            { width: w.luteal, color: 'bg-surface-container-high' },
          ]}
        />
        <p className="flex items-center gap-1.5 font-body-sm text-body-sm text-on-surface-variant">
          <Icon name={tip.icon} className="text-[15px] text-tertiary" />
          {tip.text} <span className="whitespace-nowrap">(Estimate, not medical advice.)</span>
        </p>
      </div>
    </Card>
  )
}

const BOTTLE_H = 'h-16'

export function HydrationCard({ water }: { water: WaterState }) {
  const pct = Math.min(100, Math.round((water.total / water.goal) * 100))
  return (
    <div className="flex flex-col justify-between rounded-3xl bg-surface-container-lowest p-4 shadow-glow">
      <div className="flex items-start justify-between">
        <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-secondary-fixed text-secondary">
          <Icon name="water_drop" className="text-[20px]" />
        </div>
        <span className="rounded-full bg-primary-fixed-dim/40 px-2 py-0.5 font-label-sm text-label-sm font-bold text-on-primary-container">🔥 5-day</span>
      </div>
      {water.error ? (
        <div className="my-3">
          <ErrorState message="Could not load water." onRetry={() => void water.reload()} />
        </div>
      ) : (
        <div className="my-3 flex items-center gap-3">
          <div
            role="progressbar"
            aria-label="Water today"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className={`relative flex w-12 flex-shrink-0 items-end overflow-hidden rounded-xl bg-surface-container-high p-0.5 shadow-inner ${BOTTLE_H}`}
          >
            <div
              data-testid="bottle-fill"
              className="w-full rounded-b-lg bg-gradient-to-t from-primary to-secondary-container transition-all duration-500"
              style={{ height: `${pct}%` }}
            />
            <span className="absolute inset-0 flex items-center justify-center font-label-sm text-label-sm font-bold text-on-surface">{pct}%</span>
          </div>
          <div>
            <span className="block font-label-sm text-label-sm uppercase tracking-wider text-secondary">Hydration</span>
            <div className="font-headline-sm text-headline-sm text-on-surface">
              {water.loading ? <Skeleton className="h-5 w-14" /> : <span data-testid="water-total">{water.total.toLocaleString()}</span>}{' '}
              <span className="font-body-sm text-body-sm font-normal text-on-surface-variant">/ {water.goal.toLocaleString()} ml</span>
            </div>
          </div>
        </div>
      )}
      <PillButton variant="micro" icon="add" fullWidth className="!bg-surface-container-high" onClick={() => void water.addMl(250)}>
        250ml
      </PillButton>
    </div>
  )
}

export function LifestyleCard() {
  // The liver-specific badge is only for users who chose Fatty liver.
  const liver = useChosenConditions().includes('liver')
  return (
    <div className="flex flex-col justify-between rounded-3xl bg-surface-container-lowest p-4 shadow-glow">
      <div className="flex items-start justify-between">
        <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-tertiary-fixed text-tertiary">
          <Icon name="vital_signs" className="text-[20px]" />
        </div>
        <span className="rounded-full bg-tertiary-container px-2 py-0.5 font-label-sm text-label-sm font-bold text-on-tertiary-container">Steady</span>
      </div>
      <div className="my-3">
        <span className="block font-label-sm text-label-sm uppercase tracking-wider text-tertiary">Lifestyle sync</span>
        <div className="mt-1 font-display-lg-mobile text-display-lg-mobile leading-none text-on-surface">{SAMPLE_LIFESTYLE.score}%</div>
        <p className="mt-1.5 line-clamp-2 font-body-sm text-body-sm text-on-surface-variant">{SAMPLE_LIFESTYLE.note}</p>
      </div>
      <div className="flex items-center gap-1.5 rounded-xl bg-surface-container-low px-2.5 py-1.5">
        <Icon name="verified" className="text-[16px] text-tertiary" />
        <span className="truncate font-label-sm text-label-sm font-semibold text-tertiary">{liver ? SAMPLE_LIFESTYLE.badge : SAMPLE_LIFESTYLE.neutralBadge}</span>
      </div>
    </div>
  )
}

const MACRO_ROWS = [
  { key: 'carbs', label: 'Carbs', color: 'bg-primary-container' },
  { key: 'protein', label: 'Protein', color: 'bg-secondary-fixed' },
  { key: 'fat', label: 'Fat', color: 'bg-tertiary-container' },
] as const

/** Today's intake from the meal diary. All numbers are estimates. */
export function NutritionCard() {
  const { items, loading, error, reload } = useTodayRecords<Record<string, unknown>>('meal')
  const { profile } = useProfile()
  const targets = targetsFor(profile.calorieTargetKcal)
  const eaten = sumMacros(items.flatMap((r) => parseMeal(r.data) ?? []))
  const remaining = Math.round(targets.kcal - eaten.kcal)
  return (
    <Card>
      <SectionHeader
        icon="restaurant"
        eyebrow="Nourishment"
        title="Daily fuel • gentle glow"
        right={
          <span className="flex-shrink-0 font-title-md text-title-md font-bold text-primary">
            {eaten.kcal.toLocaleString()} <span className="font-body-sm text-body-sm font-normal text-on-surface-variant">kcal (est.)</span>
          </span>
        }
      />
      {error ? (
        <ErrorState message="Could not load today's meals." onRetry={() => void reload()} />
      ) : (
        <>
          <div className="flex items-center gap-5">
            <ProgressRing value={eaten.kcal / targets.kcal} label="Calories eaten, estimated">
              <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">{remaining >= 0 ? 'Remaining' : 'Over'}</span>
              <span className="font-title-md text-title-md font-bold text-on-surface">{Math.abs(remaining)}</span>
            </ProgressRing>
            <div className="flex flex-1 flex-col gap-2.5">
              {MACRO_ROWS.map((m) => (
                <div key={m.key}>
                  <div className="mb-1 flex justify-between font-label-sm text-label-sm text-on-surface-variant">
                    <span>{m.label}</span>
                    <span className="font-semibold text-on-surface">{eaten[m.key]}g / {targets[m.key]}g</span>
                  </div>
                  <ProgressBar value={eaten[m.key] / targets[m.key]} color={m.color} label={m.label} />
                </div>
              ))}
            </div>
          </div>
          {!loading && items.length === 0 && (
            <p className="mt-3 font-body-sm text-body-sm text-on-surface-variant">
              Nothing logged yet today.{' '}
              <Link to="/nutrition/meal-diary" className="font-bold text-primary hover:underline">
                Log your first meal
              </Link>
            </p>
          )}
        </>
      )}
    </Card>
  )
}

type ChecklistDoc = { items: Record<string, boolean> }
const EMPTY_CHECKLIST: ChecklistDoc = { items: {} }

export function MindfulChecklist({ waterTotal = 0 }: { waterTotal?: number }) {
  const { data, loading, error, reload, save } = useDailyDoc<ChecklistDoc>('checklist', EMPTY_CHECKLIST)
  const bus = useBunnyBus()
  const done = CHECKLIST_ITEMS.filter((i) => data.items[i.id]).length
  const onChange = (id: string, c: boolean) => {
    const next = { ...data.items, [id]: c }
    const allBefore = CHECKLIST_ITEMS.every((i) => data.items[i.id])
    const allAfter = CHECKLIST_ITEMS.every((i) => next[i.id])
    if (c && allAfter && !allBefore) bus.react('celebrating', { durationMs: 3000, line: pickLine('celebrating') })
    return save({ items: next })
  }
  return (
    <Card>
      <SectionHeader
        icon="checklist_rtl"
        eyebrow="Soul habits"
        accent="sage"
        title="Today's mindful checklist"
        right={<span className="font-label-sm text-label-sm text-tertiary">{loading ? '…' : `${done}/${CHECKLIST_ITEMS.length}`}</span>}
      />
      {error ? (
        <ErrorState message="Could not load your checklist." onRetry={() => void reload()} />
      ) : (
        <div className="flex flex-col gap-2">
          {CHECKLIST_ITEMS.map((i) => (
            <CheckRow
              key={i.id}
              title={i.title}
              hint={i.id === 'water' ? `💧 ${waterTotal.toLocaleString()} ml logged so far` : i.hint}
              checked={!!data.items[i.id]}
              onChange={(c) => onChange(i.id, c)}
            />
          ))}
        </div>
      )}
    </Card>
  )
}

const QUICK = [
  { to: '/nutrition/food-scanner', icon: 'photo_camera', label: 'Scan meal', bg: 'bg-primary-fixed text-primary hover:bg-primary-fixed' },
  { to: '/health/period-tracker', icon: 'healing', label: 'Symptom', bg: 'bg-secondary-fixed text-secondary' },
  { to: '/life/voice-diary', icon: 'mic', label: 'Voice note', bg: 'bg-tertiary-fixed text-tertiary' },
  { to: '/buddy/remember-this', icon: 'bookmark_heart', label: 'Remember', bg: 'bg-primary-container text-on-primary-container' },
]

export function QuickActions() {
  const navigate = useNavigate()
  const cycleOn = useCycleFeatures()
  const [pressed, setPressed] = useState<string | null>(null)
  return (
    <section className="rounded-3xl bg-surface-container-high/60 p-4 backdrop-blur-md" aria-label="Instant sanctuary log">
      <div className="mb-3 text-center">
        <span className="font-label-sm text-label-sm uppercase tracking-widest text-secondary">Instant sanctuary log</span>
      </div>
      <div className="grid grid-cols-4 gap-2.5">
        {QUICK.filter((q) => cycleOn || q.to !== '/health/period-tracker').map((q) => (
          <button
            key={q.to}
            type="button"
            onClick={() => {
              setPressed(q.to)
              navigate(q.to)
            }}
            className={cn(
              'flex flex-col items-center justify-center rounded-2xl bg-surface-container-lowest p-3 text-on-surface shadow-sm transition-colors active:scale-95',
              pressed === q.to && 'ring-2 ring-primary-container',
            )}
          >
            <div className={cn('mb-1 flex h-10 w-10 items-center justify-center rounded-full', q.bg)}>
              <Icon name={q.icon} className="text-[20px]" />
            </div>
            <span className="text-center font-label-sm text-label-sm font-semibold">{q.label}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
