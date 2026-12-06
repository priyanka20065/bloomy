/**
 * Fatty Liver Hub at /health/fatty-liver-hub: daily habits, hydration, steps, weight, lab history, notes and appointments.
 * Lab numbers are entered by hand and shown as entered. Nothing here diagnoses or interprets results.
 */
import { AppointmentsCard } from '../components/wellness/AppointmentsCard'
import { CheckInCard } from '../components/wellness/CheckInCard'
import { HubHeader, HubStatus } from '../components/wellness/HubShell'
import { EducationCards, RecommendationsCard } from '../components/wellness/InfoCards'
import { LabsCard } from '../components/wellness/LabsCard'
import { ActivityCard, HydrationCard, WeightCard } from '../components/wellness/LiverCards'
import { NotesCard } from '../components/wellness/NotesCard'
import { MonthlyTrendCard, WeeklyCard, fmtAvg } from '../components/wellness/TrendCards'
import { useWellnessHub } from '../lib/hooks/useWellnessHub'

export function LiverHub() {
  const h = useWellnessHub('liver')
  const status = <HubStatus loading={h.loading} error={h.error} onRetry={() => void h.reload()} what="fatty liver hub" />
  const week = h.weekly.current
  const todayMl = h.water?.find((d) => d.date === h.today)?.ml
  return (
    <>
      <HubHeader
        hub="liver"
        title="Fatty Liver Hub"
        intro="Keep your daily habits, lab numbers and doctor visits in one calm place."
        icon="vital_signs"
        accent="sage"
        stats={[
          { label: 'Check-ins this week', value: `${week.loggedDays} of 7` },
          { label: 'Check-in streak', value: `${h.streak} ${h.streak === 1 ? 'day' : 'days'}` },
          { label: 'Average steps', value: fmtAvg('steps', week.stats.steps.avg) },
          { label: 'Water today', value: todayMl === undefined ? '-' : `${todayMl.toLocaleString()} ml` },
        ]}
      />
      {status}
      {!h.loading && !h.error && (
        <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <CheckInCard key={h.today} hub="liver" date={h.today} initial={h.todayData} busy={h.busy} onSave={(d) => h.saveCheckIn(h.today, d)} />
            <LabsCard groups={h.labGroups} today={h.today} api={h.labsApi} />
            <WeeklyCard hub="liver" weekly={h.weekly} />
            <MonthlyTrendCard hub="liver" entries={h.entries} today={h.today} />
            <NotesCard hub="liver" notes={h.notes} today={h.today} api={h.notesApi} />
          </div>
          <div className="flex min-w-0 flex-col gap-space-lg">
            <HydrationCard water={h.water} goalMl={h.waterGoalMl} today={h.today} />
            <ActivityCard entries={h.metricEntries} today={h.today} />
            <WeightCard weight={h.weight} today={h.today} api={h.weightApi} />
            <RecommendationsCard recs={h.recs} insights={h.patterns} />
            <AppointmentsCard hub="liver" upcoming={h.appointments.upcoming} past={h.appointments.past} today={h.today} api={h.apptApi} />
          </div>
        </div>
      )}
      <EducationCards hub="liver" />
    </>
  )
}
