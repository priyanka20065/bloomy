/**
 * Period Tracker at /health/period-tracker: cycle summary, month calendar, per-day log and analytics.
 * Every future date shown is an estimate from the user's own history, never a guarantee or medical advice.
 */
import { useState, type ReactNode } from 'react'
import { DayLog } from '../components/period/DayLog'
import { PeriodAnalytics } from '../components/period/PeriodAnalytics'
import { PeriodCalendar } from '../components/period/PeriodCalendar'
import { Card, EmptyState, ErrorState, Icon, LoadingState, PillButton, SectionHeader } from '../components/ui'
import { PHASE_LABEL, phaseForDay } from '../lib/cycle'
import { parseISO } from '../lib/dates'
import { usePeriodTracker } from '../lib/hooks/usePeriodTracker'
import type { Predictions } from '../lib/period'

const fmt = (iso: string, withYear = false) =>
  parseISO(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) })

function Fact({ icon, label, children }: { icon: string; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl bg-surface-container-low p-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-container/60 text-on-primary-container">
        <Icon name={icon} className="text-[18px]" />
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="font-label-sm text-label-sm text-secondary">{label}</span>
        <span className="font-title-md text-title-md text-on-surface">{children}</span>
      </div>
    </div>
  )
}

function Summary({ pred, lastEnd }: { pred: Predictions; lastEnd?: string }) {
  const phase = phaseForDay(pred.cycleDay, pred.cycleLength, pred.periodLength)
  const cur = pred.cycles[pred.currentIndex] ?? pred.cycles[0]
  return (
    <div className="flex flex-col gap-space-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-primary-container/40 px-3 py-1 font-label-sm text-label-sm font-bold uppercase tracking-wider text-on-primary-container">
          Cycle day {pred.cycleDay} · {PHASE_LABEL[phase]}
        </span>
        <span className="font-label-sm text-label-sm text-secondary">
          Estimates based on a {pred.cycleLength}-day cycle{pred.usingLoggedAverage ? ' (your logged average)' : ''}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
        <Fact icon="water_drop" label="Last period">
          {fmt(pred.lastStart, true)}
          {lastEnd ? ` to ${fmt(lastEnd, true)}` : ''}
        </Fact>
        <Fact icon="calendar_today" label="Next period (estimate)">
          ~{fmt(pred.nextPeriod.start)} · in about {pred.daysToNextPeriod} {pred.daysToNextPeriod === 1 ? 'day' : 'days'}
        </Fact>
        <Fact icon="egg_alt" label="Ovulation (estimate)">
          ~{fmt(cur.ovulation)}
        </Fact>
        <Fact icon="favorite" label="Fertile window (estimate)">
          {fmt(cur.fertileStart)} to {fmt(cur.fertileEnd)}
        </Fact>
        <Fact icon="mood" label="PMS window (estimate)">
          {fmt(pred.nextPeriod.pmsStart)} to {fmt(pred.nextPeriod.pmsEnd)}
        </Fact>
        <Fact icon="timelapse" label="Period length">
          about {pred.periodLength} {pred.periodLength === 1 ? 'day' : 'days'}
        </Fact>
      </div>
      <p className="flex items-start gap-1.5 text-on-surface-variant/80">
        <Icon name="info" className="mt-0.5 shrink-0 text-[14px] text-secondary" />
        <span className="text-[11px] leading-tight">
          Cycle, ovulation, fertile window and PMS dates are estimates, not guarantees. They are not medical advice and cannot be used to prevent or plan a pregnancy.
        </span>
      </p>
    </div>
  )
}

export function PeriodTracker() {
  const t = usePeriodTracker()
  const [selected, setSelected] = useState<string | null>(null)

  if (t.loading && t.periodRecs.length === 0 && t.logs.length === 0 && !t.error) return <LoadingState message="Opening your cycle calendar…" />
  if (t.error) return <ErrorState message={`Could not load your cycle data. ${t.error}`} onRetry={() => void t.reload()} />

  const day = selected ?? t.today
  const lastEnd = t.periods[t.periods.length - 1]?.end
  const recordIdByStart = (start: string) => t.periodRecs.find((r) => r.data.start === start)?.id

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Period tracker</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Log your days, see your pattern, and get gentle estimates for what may come next.</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex min-w-0 flex-col gap-space-lg">
          <Card className="flex flex-col gap-space-md !rounded-xl !p-space-lg">
            <SectionHeader icon="calendar_month" accent="rose" title="Your cycle" className="!mb-0" right={<span className="rounded-full bg-secondary-fixed px-2.5 py-1 font-label-sm text-label-sm font-bold text-on-secondary-fixed">Estimated</span>} />
            {t.pred ? (
              <Summary pred={t.pred} lastEnd={lastEnd} />
            ) : (
              <EmptyState
                title="Log your first period"
                description="Tell Bloomly when your last period started and it will estimate your cycle. Pick an earlier day in the calendar to add it with a past date."
                action={
                  <PillButton variant="primary" icon="water_drop" disabled={t.busy} onClick={() => void t.startPeriod(t.today)}>
                    My period started today
                  </PillButton>
                }
              />
            )}
            {t.pred && (
              <div className="flex flex-wrap gap-2">
                <PillButton variant="compact" icon="water_drop" disabled={t.busy} onClick={() => void t.startPeriod(t.today)}>
                  Period started today
                </PillButton>
                <PillButton variant="compactPlum" icon="check_circle" disabled={t.busy} onClick={() => void t.endPeriod(t.today)}>
                  Period ended today
                </PillButton>
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-space-lg !rounded-xl !p-space-lg">
            <PeriodCalendar model={t.calendar} today={t.today} selected={selected} onSelect={setSelected} />
            <hr className="border-hairline" />
            <DayLog
              key={day}
              date={day}
              today={t.today}
              entry={t.logByDate.get(day)}
              kinds={t.calendar.kinds(day)}
              busy={t.busy}
              onSave={(d) => t.saveLog(day, d)}
              onPeriodStart={() => void t.startPeriod(day)}
              onPeriodEnd={() => void t.endPeriod(day)}
            />
          </Card>
        </div>

        <PeriodAnalytics
          analytics={t.analytics}
          logs={t.logs}
          today={t.today}
          useLoggedAverage={t.useLoggedAverage}
          onToggleAverage={(on) => void t.setUseLoggedAverage(on)}
          onRemove={(id) => void t.removePeriod(id)}
          recordIdByStart={recordIdByStart}
          busy={t.busy}
        />
      </div>
    </>
  )
}
