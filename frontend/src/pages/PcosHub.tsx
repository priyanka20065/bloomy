/**
 * PCOS Hub at /health/pcos-hub: daily check-in, weekly and monthly views, cycle regularity from the Period Tracker,
 * notes, appointments, learning cards and gentle ideas. It describes the person's own entries and never diagnoses.
 */
import { AppointmentsCard } from '../components/wellness/AppointmentsCard'
import { CheckInCard } from '../components/wellness/CheckInCard'
import { Chart } from '../components/wellness/Chart'
import { HubHeader, HubLink, HubStatus } from '../components/wellness/HubShell'
import { EducationCards, RecommendationsCard } from '../components/wellness/InfoCards'
import { NotesCard } from '../components/wellness/NotesCard'
import { MonthlyTrendCard, WeeklyCard, fmtAvg } from '../components/wellness/TrendCards'
import { Card, SectionHeader } from '../components/ui'
import { useWellnessHub } from '../lib/hooks/useWellnessHub'
import { parseISO } from '../lib/dates'

export function PcosHub() {
  const h = useWellnessHub('pcos')
  const status = <HubStatus loading={h.loading} error={h.error} onRetry={() => void h.reload()} what="PCOS hub" />
  const cycle = h.cycle
  const week = h.weekly.current
  const irregular = cycle?.irregularity
  return (
    <>
      <HubHeader
        hub="pcos"
        title="PCOS Hub"
        intro="Notice patterns in your cycle, skin, energy and habits, and bring them to your doctor."
        icon="hub"
        accent="lavender"
        stats={[
          { label: 'Check-ins this week', value: `${week.loggedDays} of 7` },
          { label: 'Check-in streak', value: `${h.streak} ${h.streak === 1 ? 'day' : 'days'}` },
          { label: 'Average cycle', value: cycle?.avgCycle ? `${cycle.avgCycle} days` : 'Not enough data' },
          { label: 'Average energy', value: fmtAvg('energy', week.stats.energy.avg) },
        ]}
      />
      {status}
      {!h.loading && !h.error && (
        <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <CheckInCard key={h.today} hub="pcos" date={h.today} initial={h.todayData} busy={h.busy} onSave={(d) => h.saveCheckIn(h.today, d)} />
            <WeeklyCard hub="pcos" weekly={h.weekly} />
            <MonthlyTrendCard hub="pcos" entries={h.entries} today={h.today} />
            <NotesCard hub="pcos" notes={h.notes} today={h.today} api={h.notesApi} />
          </div>
          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Cycle regularity">
              <SectionHeader icon="calendar_month" accent="rose" title="Cycle regularity" right={<HubLink to="/health/period-tracker" icon="open_in_new">Period tracker</HubLink>} />
              {cycle === null ? (
                <p className="font-body-md text-body-md text-on-surface-variant">Your cycle data could not be loaded right now. Try again in a moment.</p>
              ) : cycle.cycles.length === 0 ? (
                <p className="font-body-md text-body-md text-on-surface-variant">Log at least two periods in the Period Tracker and your cycle lengths will show up here.</p>
              ) : (
                <>
                  <p className="mb-2 font-body-md text-body-md text-on-surface">
                    {cycle.cycles.length} logged {cycle.cycles.length === 1 ? 'cycle' : 'cycles'}, from {cycle.minCycle} to {cycle.maxCycle} days (average {cycle.avgCycle}).
                  </p>
                  <Chart title="Recent cycle lengths" unit="days" points={cycle.cycles.slice(-6).map((c) => ({ label: parseISO(c.start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), value: c.length }))} />
                  {irregular && irregular.reasons.length > 0 ? (
                    <ul className="mt-2 list-disc pl-5 font-body-md text-body-md text-on-surface-variant">
                      {irregular.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 font-body-md text-body-md text-on-surface-variant">Your logged cycle lengths are close to each other.</p>
                  )}
                  {irregular?.irregular && <p className="mt-2 font-body-md text-body-md text-on-surface">Your cycle lengths vary. It is worth mentioning this to your doctor.</p>}
                </>
              )}
            </Card>
            <RecommendationsCard recs={h.recs} insights={h.patterns} />
            <AppointmentsCard hub="pcos" upcoming={h.appointments.upcoming} past={h.appointments.past} today={h.today} api={h.apptApi} />
          </div>
        </div>
      )}
      <EducationCards hub="pcos" />
    </>
  )
}
