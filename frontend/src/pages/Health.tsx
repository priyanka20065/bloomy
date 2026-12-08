import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BunnyAvatar, Card, Chip, ErrorState, Icon, SectionHeader, Skeleton } from '../components/ui'
import { CyclePrompt } from '../components/home/HomeSections'
import { HubTiles } from './HubPage'
import { cn } from '../lib/cn'
import {
  DIAL_RADIUS,
  PHASE_LABEL,
  cycleInfo,
  dialArc,
  dialNode,
  type CycleInfo,
  type CycleInput,
} from '../lib/cycle'
import { addDays } from '../lib/dates'
import { useCycle } from '../lib/hooks/useCycle'
import { useDailyDoc } from '../lib/hooks/useDailyDoc'
import { useChosenConditions } from '../lib/hooks/useChosenConditions'
import { useCycleFeatures } from '../lib/hooks/useCycleFeatures'
import { usePcosSnapshot } from '../lib/hooks/usePcosSnapshot'
import { fmtAvg } from '../components/wellness/TrendCards'
import {
  PHASE_TIP,
  SAMPLE_ANALYTICS,
  SAMPLE_LOGGED_OFFSETS,
  SYMPTOM_CHIPS,
} from '../data/sample'

const shortDate = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function CycleDial({ info }: { info: CycleInfo }) {
  const period = dialArc(1, info.periodLength, info.cycleLength)
  const fertile = dialArc(info.fertileStart, info.fertileEnd - info.fertileStart + 1, info.cycleLength)
  const node = dialNode(info.day, info.cycleLength)
  const inFertile = info.day >= info.fertileStart && info.day <= info.fertileEnd
  return (
    <div className="relative my-4 flex items-center justify-center py-2">
      <svg
        viewBox="0 0 200 200"
        className="h-56 w-56 -rotate-90"
        role="img"
        aria-label={`Cycle day ${info.day} of ${info.cycleLength}, estimated`}
      >
        <circle cx="100" cy="100" r={DIAL_RADIUS} fill="none" className="text-surface-container-high" stroke="currentColor" strokeWidth="12" />
        <circle
          data-testid="dial-period"
          cx="100"
          cy="100"
          r={DIAL_RADIUS}
          fill="none"
          className="text-primary-container"
          stroke="currentColor"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={period.dasharray}
          strokeDashoffset={period.dashoffset}
        />
        <circle
          data-testid="dial-fertile"
          cx="100"
          cy="100"
          r={DIAL_RADIUS}
          fill="none"
          className="text-secondary-fixed-dim"
          stroke="currentColor"
          strokeOpacity="0.55"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={fertile.dasharray}
          strokeDashoffset={fertile.dashoffset}
        />
        <circle
          data-testid="dial-node"
          cx={node.x}
          cy={node.y}
          r="8"
          className="text-primary drop-shadow"
          fill="#ffffff"
          stroke="currentColor"
          strokeWidth="3"
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-label-sm text-label-sm uppercase tracking-widest text-secondary">Current cycle</span>
        <div className="flex items-baseline justify-center">
          <span className="font-display-lg text-display-lg text-on-surface">{info.day}</span>
          <span className="ml-0.5 font-title-md text-title-md text-primary">d</span>
        </div>
        <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-secondary-fixed px-2.5 py-0.5 text-on-secondary-fixed">
          <Icon name="favorite" filled className="text-[12px]" />
          <span className="font-label-sm text-label-sm font-bold">{inFertile ? 'Est. fertile' : PHASE_LABEL[info.phase]}</span>
        </div>
        <p className="mt-1.5 font-body-sm text-body-sm text-on-surface-variant">Next period in ~{info.daysToNextPeriod} days</p>
      </div>
    </div>
  )
}

function DialCard({ info }: { info: CycleInfo }) {
  return (
    <Card className="overflow-hidden !rounded-xl !p-space-lg">
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary-container/30 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -left-16 h-48 w-48 rounded-full bg-secondary-container/35 blur-3xl" />
      <div className="relative z-10 flex items-center justify-between">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-primary-container/40 px-3 py-1 text-on-primary-container">
          <Icon name="arrow_back_ios_new" filled className="text-[15px]" />
          <span className="font-label-sm text-label-sm uppercase tracking-wider">{PHASE_LABEL[info.phase]} phase</span>
        </div>
        <div className="flex items-center gap-1 text-secondary">
          <Icon name="water_drop" className="text-[16px]" />
          <span className="font-label-sm text-label-sm font-semibold">Estimated</span>
        </div>
      </div>
      <CycleDial info={info} />
      <div className="relative z-10 grid grid-cols-2 gap-space-sm pt-2">
        <div className="flex items-center gap-2.5 rounded-2xl bg-surface-container-low p-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-container/70 text-on-primary-container">
            <Icon name="egg_alt" className="text-[18px]" />
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-label-sm text-label-sm text-secondary">Est. fertile window</span>
            <span className="truncate font-title-md text-title-md text-on-surface">Days {info.fertileStart}–{info.fertileEnd}</span>
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-2xl bg-surface-container-low p-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tertiary-container/60 text-on-tertiary-container">
            <Icon name="calendar_today" className="text-[18px]" />
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-label-sm text-label-sm text-secondary">Estimated period</span>
            <span className="truncate font-title-md text-title-md text-on-surface">{shortDate(info.nextPeriod)}</span>
          </div>
        </div>
      </div>
      <div className="relative z-10 mt-3 flex items-start gap-1.5 pt-2 text-on-surface-variant/80">
        <Icon name="info" className="mt-0.5 shrink-0 text-[14px] text-secondary" />
        <p className="text-[11px] leading-tight">All dates and phases are personalised statistical estimates, not a medical diagnosis or a way to prevent pregnancy.</p>
      </div>
    </Card>
  )
}

type SymptomDoc = { selected: string[] }
const EMPTY_SYMPTOMS: SymptomDoc = { selected: [] }

function Ribbon({ input, hasLogToday }: { input: CycleInput; hasLogToday: boolean }) {
  const today = new Date()
  const [picked, setPicked] = useState(0)
  const todayRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    todayRef.current?.scrollIntoView?.({ inline: 'center', block: 'nearest' })
  }, [])
  const days = [-3, -2, -1, 0, 1, 2, 3].map((o) => {
    const d = addDays(today, o)
    const c = cycleInfo(input, d)
    return {
      o,
      d,
      period: c.day <= c.periodLength,
      peak: c.day === c.ovulationDay,
      fertile: c.day >= c.fertileStart && c.day <= c.fertileEnd,
      logged: o === 0 ? hasLogToday : SAMPLE_LOGGED_OFFSETS.includes(o),
      day: c.day,
    }
  })
  const first = days[0]
  const last = days[days.length - 1]
  return (
    <section className="flex w-full flex-col gap-space-sm" aria-label="Cycle ribbon">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Icon name="calendar_month" className="text-[20px] text-primary" />
          <h2 className="font-title-md text-title-md text-on-surface">
            {today.toLocaleDateString(undefined, { month: 'long' })} cycle horizon
          </h2>
        </div>
        <span className="font-label-sm text-label-sm font-medium text-secondary">Cycle day {first.day} – {last.day}</span>
      </div>
      <div className="no-scrollbar -mx-margin flex items-center gap-2 overflow-x-auto px-margin pb-1 lg:mx-0 lg:justify-between lg:px-0">
        {days.map((x) => {
          const sel = x.o === picked
          return (
            <button
              key={x.o}
              ref={x.o === 0 ? todayRef : undefined}
              type="button"
              aria-pressed={sel}
              aria-label={`${x.d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}, cycle day ${x.day}`}
              onClick={() => setPicked(x.o)}
              className={cn(
                'flex h-20 min-w-[50px] flex-col items-center justify-between rounded-2xl px-1 py-2.5 shadow-sm transition-transform active:scale-95',
                sel ? 'min-w-[54px] bg-primary text-on-primary shadow-md' : 'bg-surface-container-lowest text-on-surface',
              )}
            >
              <span className={cn('font-label-sm text-label-sm uppercase', sel ? 'font-bold text-on-primary' : 'text-secondary')}>
                {x.o === 0 ? 'Today' : x.d.toLocaleDateString(undefined, { weekday: 'short' })}
              </span>
              <span className="font-title-md text-title-md font-bold">{x.d.getDate()}</span>
              <span className="flex h-2 items-center gap-0.5">
                {x.period && <i className="h-1.5 w-1.5 rounded-full bg-primary-container ring-1 ring-primary/30" />}
                {x.peak ? (
                  <i className="h-2 w-2 rounded-full bg-secondary-fixed ring-2 ring-primary" />
                ) : (
                  x.fertile && <i className="h-1.5 w-1.5 rounded-full bg-secondary-container ring-1 ring-secondary/30" />
                )}
                {x.logged && <i className="h-1.5 w-1.5 rounded-full bg-tertiary-container" />}
                {!x.period && !x.fertile && !x.logged && <i className="h-2 w-2 rounded-full bg-surface-container-highest" />}
              </span>
            </button>
          )
        })}
      </div>
      <div className="flex items-center justify-between px-1 font-label-sm text-label-sm text-on-surface-variant">
        {[
          ['bg-primary-container', 'Period'],
          ['bg-secondary-fixed ring-1 ring-primary', 'Est. ovulation'],
          ['bg-secondary-container', 'Fertile'],
          ['bg-tertiary-container', 'Logged'],
        ].map(([c, l]) => (
          <div key={l} className="flex items-center gap-1">
            <span className={`h-2 w-2 rounded-full ${c}`} />
            <span>{l}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function Symptoms({ doc }: { doc: ReturnType<typeof useDailyDoc<SymptomDoc>> }) {
  const sel = new Set(doc.data.selected)
  const toggle = (id: string) => {
    const next = new Set(sel)
    if (!next.delete(id)) next.add(id)
    doc.save({ selected: [...next] })
  }
  return (
    <section id="symptoms" className="flex w-full scroll-mt-20 flex-col gap-space-sm" aria-label="Daily biomarkers and symptoms">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Icon name="magic_button" className="text-[20px] text-primary" />
          <h2 className="font-title-md text-title-md text-on-surface">Daily biomarkers &amp; symptoms</h2>
        </div>
        <Link to="/health/period-tracker" className="font-label-sm text-label-sm font-bold text-primary hover:underline">
          Edit all
        </Link>
      </div>
      {doc.error ? (
        <ErrorState message="Could not load today's log." onRetry={() => void doc.reload()} />
      ) : (
        <div className={cn('no-scrollbar -mx-margin flex items-center gap-2 overflow-x-auto px-margin pb-1 lg:mx-0 lg:flex-wrap lg:px-0', doc.loading && 'opacity-60')}>
          {SYMPTOM_CHIPS.map((c) => (
            <Chip
              key={c.id}
              icon={c.icon}
              accent="rose"
              selected={sel.has(c.id)}
              onClick={() => toggle(c.id)}
              className="h-10 flex-shrink-0 whitespace-nowrap px-3.5 shadow-sm"
            >
              {c.label}
            </Chip>
          ))}
        </div>
      )}
    </section>
  )
}

function HarmonyCard() {
  const s = usePcosSnapshot()
  const week = s.weekly.current
  const cycle = s.cycle
  const tiles = [
    { label: 'Check-ins', icon: 'edit_note', value: `${week.loggedDays} of 7 days` },
    { label: 'Avg energy', icon: 'bolt', value: fmtAvg('energy', week.stats.energy.avg) },
    { label: 'Avg exercise', icon: 'directions_walk', value: fmtAvg('exerciseMin', week.stats.exerciseMin.avg) },
  ]
  return (
    <Card className="flex flex-col gap-space-md !rounded-xl !p-space-lg" aria-label="PCOS and hormonal harmony">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-tertiary-fixed text-on-tertiary-fixed">
            <Icon name="vital_signs" className="text-[20px]" />
          </div>
          <div className="flex flex-col">
            <h2 className="font-title-md text-title-md text-on-surface">PCOS &amp; hormonal harmony</h2>
            <span className="font-label-sm text-label-sm text-secondary">Your last 7 days</span>
          </div>
        </div>
      </div>
      {s.loading ? (
        <Skeleton className="h-16 w-full" />
      ) : s.hasData ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            {tiles.map((m) => (
              <div key={m.label} className="flex flex-col rounded-2xl bg-surface-container-low p-2.5">
                <span className="truncate font-label-sm text-label-sm text-secondary">{m.label}</span>
                <div className="mt-1 flex items-center gap-1">
                  <Icon name={m.icon} className="text-[16px] text-tertiary" />
                  <span className="truncate font-title-md text-title-md font-bold text-on-surface">{m.value}</span>
                </div>
              </div>
            ))}
          </div>
          {cycle && cycle.cycles.length > 0 && (
            <div className="flex flex-col gap-1 rounded-2xl bg-surface-container-high/60 p-3.5">
              <span className="font-label-sm text-label-sm font-bold uppercase tracking-wider text-secondary">Cycle regularity</span>
              <p className="font-body-md text-body-md text-on-surface">
                {cycle.cycles.length} logged {cycle.cycles.length === 1 ? 'cycle' : 'cycles'}, average {cycle.avgCycle} days
                {cycle.irregularity.irregular ? '. Your cycle lengths vary, which is worth mentioning to your doctor.' : '.'}
              </p>
            </div>
          )}
        </>
      ) : (
        <p className="rounded-2xl bg-surface-container-low p-3.5 font-body-md text-body-md text-on-surface-variant">
          Nothing logged yet. A quick check-in in the PCOS Hub starts your weekly picture.
        </p>
      )}
      <Link to="/health/pcos-hub" className="inline-flex items-center gap-1.5 self-start font-label-lg text-label-lg font-bold text-primary hover:underline">
        Open PCOS Hub
        <Icon name="arrow_forward" className="text-[17px]" />
      </Link>
    </Card>
  )
}export function Health() {
  const { input, info, hasData } = useCycle()
  const doc = useDailyDoc<SymptomDoc>('symptom', EMPTY_SYMPTOMS)
  const tip = PHASE_TIP[info.phase]
  // The PCOS card and its 'Open PCOS Hub' link are only for users who chose PCOS.
  const pcosChosen = useChosenConditions().includes('pcos')
  const cycleOn = useCycleFeatures()
  // Every card on this page is a cycle card (dial, ribbon, symptoms, hormone tip, snapshot), so male profiles see only the module tiles.
  if (!cycleOn) return <HubTiles tab="health" />
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        {hasData ? <DialCard info={info} /> : <CyclePrompt />}
        <div className="flex flex-col gap-space-lg">
          {hasData && <Ribbon input={input} hasLogToday={doc.data.selected.length > 0} />}
          <Symptoms doc={doc} />
        </div>
        {pcosChosen && <HarmonyCard />}
        <div className="flex flex-col gap-space-lg">
          <Card className="flex flex-col gap-space-md overflow-hidden !rounded-xl !bg-gradient-to-br from-primary-fixed/40 via-surface-container-lowest to-surface-container-lowest !p-space-lg">
            <div className="flex items-start gap-3.5">
              <BunnyAvatar size="sm" />
              <div className="flex min-w-0 flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="font-title-md text-title-md text-on-surface">Bunny's hormone tip</span>
                  <Icon name="cruelty_free" filled className="text-[16px] text-primary" />
                </div>
                <p className="mt-1 font-body-md text-body-md text-on-surface-variant">{hasData ? tip.bunny : 'Add your last period and I can share gentle tips for your phase.'}</p>
              </div>
            </div>
            <Link to="/health/period-tracker" className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-white/60 bg-primary-container px-space-xl py-3 font-label-lg text-label-lg font-bold text-on-primary-container shadow-glow-sm transition-transform hover:bg-primary-fixed-dim active:scale-95">
              <Icon name="edit_calendar" className="text-[17px]" />
              Log today's symptoms
            </Link>
          </Card>
          <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg">
            <SectionHeader icon="analytics" accent="plum" title="Analytics snapshot" className="!mb-1" right={<span className="font-label-sm text-label-sm text-on-surface-variant">Last 6 months (sample)</span>} />
            <div className="mt-1 grid grid-cols-3 gap-2">
              {SAMPLE_ANALYTICS.map((a) => (
                <div key={a.label} className="flex flex-col items-center rounded-2xl bg-surface-container-low p-3 text-center">
                  {doc.loading ? <Skeleton className="h-8 w-8" /> : <span className={cn('font-display-lg-mobile text-display-lg-mobile', a.color)}>{a.value}</span>}
                  <span className="mt-0.5 font-label-sm text-label-sm uppercase text-secondary">{a.label}</span>
                  <span className="mt-1 text-[10px] font-medium text-on-surface-variant">{a.note}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
      <HubTiles tab="health" />
    </>
  )
}
