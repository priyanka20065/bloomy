/**
 * Config-driven hub for Thyroid, Diabetes, Anaemia, High blood pressure and Migraine at /health/<slug>.
 * Check-ins, notes and appointments use the same building blocks as the PCOS and Fatty liver hubs.
 * Readings are typed by hand and shown as entered. Nothing here diagnoses or interprets a number.
 */
import { AppointmentsCard } from '../components/wellness/AppointmentsCard'
import { ConditionCheckIn, RecentEntriesCard } from '../components/wellness/ConditionCards'
import { HubHeader, HubStatus } from '../components/wellness/HubShell'
import { EducationCards, RecommendationsCard } from '../components/wellness/InfoCards'
import { NotesCard } from '../components/wellness/NotesCard'
import { MonthlyTrendCard, WeeklyCard, fmtAvg } from '../components/wellness/TrendCards'
import { CONDITION_HUB_CONFIG } from '../lib/conditionHubs'
import { useWellnessHub } from '../lib/hooks/useWellnessHub'
import { METRIC_INFO, type NewHub } from '../lib/wellness'

export function ConditionHub({ hubKey }: { hubKey: NewHub }) {
  const config = CONDITION_HUB_CONFIG[hubKey]
  const h = useWellnessHub(hubKey)
  const status = <HubStatus loading={h.loading} error={h.error} onRetry={() => void h.reload()} what={`${config.title.toLowerCase()}`} />
  const week = h.weekly.current
  const stats = [
    { label: 'Check-ins this week', value: `${week.loggedDays} of 7` },
    { label: 'Check-in streak', value: `${h.streak} ${h.streak === 1 ? 'day' : 'days'}` },
    ...config.headerMetrics.map((m) => ({
      label: m === 'headache_level' ? 'Headache levels logged' : `Average ${METRIC_INFO[m].label.toLowerCase()}`,
      value: m === 'headache_level' ? `${week.stats[m].count} of 7 days` : fmtAvg(m, week.stats[m].avg),
    })),
    ...(config.readings.length > 0 && config.key !== 'migraine'
      ? [{ label: 'Days with a reading', value: `${Math.max(...config.readings.map((m) => week.stats[m].count))} of 7` }]
      : []),
  ]
  return (
    <>
      <HubHeader hub={hubKey} title={config.title} intro={config.intro} icon={config.icon} accent={config.accent} stats={stats.slice(0, 4)}>
        <p className="font-body-md text-body-md text-on-surface-variant">This is not medical advice.</p>
      </HubHeader>
      {status}
      {!h.loading && !h.error && (
        <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <ConditionCheckIn key={h.today} config={config} date={h.today} initial={h.todayData} busy={h.busy} onSave={(d) => h.saveCheckIn(h.today, d)} />
            <RecentEntriesCard config={config} entries={h.entries} today={h.today} />
            <WeeklyCard hub={hubKey} weekly={h.weekly} />
            <MonthlyTrendCard hub={hubKey} entries={h.metricEntries} today={h.today} />
            <NotesCard hub={hubKey} notes={h.notes} today={h.today} api={h.notesApi} />
          </div>
          <div className="flex min-w-0 flex-col gap-space-lg">
            <RecommendationsCard recs={h.recs} insights={h.patterns} />
            <AppointmentsCard hub={hubKey} upcoming={h.appointments.upcoming} past={h.appointments.past} today={h.today} api={h.apptApi} />
          </div>
        </div>
      )}
      <EducationCards hub={hubKey} />
    </>
  )
}
