/**
 * Nutrition Insights at /nutrition/nutrition-insights: what the last 7 or 30 days of meals and water add up to.
 * Everything comes from the person's own records; notes need a minimum number of logged days. Estimates, not advice.
 */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, EmptyState, ErrorState, LoadingState, ProgressBar, SectionHeader } from '../components/ui'
import { Chart } from '../components/wellness/Chart'
import { Disclaimer } from '../components/wellness/Fields'
import { MEAL_DIARY_PATH } from '../components/nutrition/openMealEditor'
import { useProfile } from '../lib/auth'
import { addDays, parseISO, toISO } from '../lib/dates'
import { useMeals } from '../lib/hooks/useMeals'
import { useRecordSet } from '../lib/hooks/useRecordSet'
import { DEFAULT_WATER_GOAL_ML, type WaterData } from '../lib/hooks/useWater'
import { MEAL_LABEL, MEAL_TYPES, waterByDate } from '../lib/nutrition'
import { MIN_INSIGHT_MEALS_DAYS, summarize } from '../lib/nutritionInsights'
import { cn } from '../lib/cn'

const RANGES = [7, 30] as const
const MACRO_ROWS = [
  { key: 'kcal', label: 'Calories', unit: 'kcal' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'carbs', label: 'Carbs', unit: 'g' },
  { key: 'fat', label: 'Fat', unit: 'g' },
  { key: 'fiber', label: 'Fibre', unit: 'g' },
] as const
const SPLIT = [
  { key: 'protein', label: 'Protein', color: 'bg-primary-container' },
  { key: 'carbs', label: 'Carbs', color: 'bg-tertiary-container' },
  { key: 'fat', label: 'Fat', color: 'bg-secondary-fixed-dim' },
] as const
const shortDay = (iso: string) => parseISO(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export function NutritionInsights() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(7)
  const { profile } = useProfile()
  const today = toISO(new Date())
  const from = toISO(addDays(parseISO(today), -29))
  // Always load 30 days; switching the range does not need another request.
  const m = useMeals(from)
  const water = useRecordSet<WaterData>('water', { from, to: today })
  const goal = profile.waterGoalMl && profile.waterGoalMl > 0 ? profile.waterGoalMl : DEFAULT_WATER_GOAL_ML
  const waterMap = useMemo(() => waterByDate(water.items), [water.items])
  const male = profile.sex === 'male'
  const s = useMemo(() => {
    // The PCOS tip is a cycle-related feature, so male profiles never get it from a stored PCOS goal or condition.
    const keep = (list: string[] | undefined) => (male ? list?.filter((x) => !x.toLowerCase().includes('pcos')) : list)
    return summarize({ meals: m.meals, water: waterMap, waterGoalMl: goal, targets: m.targets, today, days, goals: keep(profile.goals), conditions: keep(profile.conditions) })
  }, [m.meals, waterMap, goal, m.targets, today, days, profile.goals, profile.conditions, male])
  const error = m.error ?? water.error
  const loading = m.loading || water.loading
  const retry = () => {
    void m.reload()
    void water.reload()
  }

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Nutrition Insights</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Gentle patterns from the meals and water you have logged.</p>
        <Disclaimer className="mt-2">Based only on what you logged. Calories and nutrients are estimates, and these notes are general wellness ideas, not medical advice.</Disclaimer>
      </div>

      <div role="radiogroup" aria-label="Time range" className="flex gap-2">
        {RANGES.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={days === n}
            onClick={() => setDays(n)}
            className={cn(
              'h-10 rounded-full border px-4 font-label-lg text-label-lg',
              days === n ? 'border-primary-container bg-primary-container font-bold text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
            )}
          >
            Last {n} days
          </button>
        ))}
      </div>

      {error ? (
        <ErrorState message={`Could not load your logs. ${error}`} onRetry={retry} />
      ) : loading ? (
        <LoadingState message="Gathering your logs..." />
      ) : s.mealCount === 0 ? (
        <EmptyState
          bunny={false}
          title="Not enough to show yet"
          description={`Log a few meals and your patterns will appear here. Notes start once you have ${MIN_INSIGHT_MEALS_DAYS} logged days.`}
          action={
            <Link to={MEAL_DIARY_PATH} className="font-label-lg text-label-lg font-bold text-primary hover:underline">
              Open the meal diary
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Insights">
              <SectionHeader icon="auto_awesome" accent="sage" title="Notes for you" />
              {s.insights.length === 0 ? (
                <p className="font-body-md text-body-md text-on-surface-variant">
                  {s.loggedDays < MIN_INSIGHT_MEALS_DAYS
                    ? `You have logged ${s.loggedDays} of the last ${days} days. Notes appear after ${MIN_INSIGHT_MEALS_DAYS} logged days, so keep going at your own pace.`
                    : 'Nothing stands out in this period. Your logs look steady.'}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {s.insights.map((i) => (
                    <li key={i.id} className="rounded-2xl bg-surface-container-low p-3 font-body-md text-body-md text-on-surface">
                      {i.text}
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="!rounded-xl !p-space-lg" aria-label="Daily averages">
              <SectionHeader icon="donut_large" accent="peach" title="Daily average vs target" right={<span className="font-label-md text-label-md text-secondary">{s.loggedDays} logged {s.loggedDays === 1 ? 'day' : 'days'}</span>} />
              <ul className="flex flex-col gap-3">
                {s.avg &&
                  s.vsTarget &&
                  MACRO_ROWS.map((r) => (
                    <li key={r.key}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-label-lg text-label-lg text-on-surface">{r.label}</span>
                        <span className="font-label-md text-label-md text-secondary">
                          ~{s.avg![r.key]} {r.unit} of ~{m.targets[r.key]} {r.unit} ({Math.round(s.vsTarget![r.key] * 100)}%)
                        </span>
                      </div>
                      <ProgressBar value={Math.min(1, s.vsTarget![r.key])} label={`${r.label} average against target`} className="mt-1" />
                    </li>
                  ))}
              </ul>
            </Card>

            <Card className="!rounded-xl !p-space-lg" aria-label="Macro split">
              <SectionHeader icon="pie_chart" accent="rose" title="Where calories came from" />
              {s.split ? (
                <>
                  <div role="img" aria-label={`Calories from protein ${s.split.protein}%, carbs ${s.split.carbs}%, fat ${s.split.fat}%`} className="flex h-4 w-full overflow-hidden rounded-full bg-surface-container-highest">
                    {SPLIT.map((x) => (
                      <div key={x.key} className={x.color} style={{ width: `${s.split![x.key]}%` }} />
                    ))}
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    {SPLIT.map((x) => (
                      <li key={x.key} className="flex items-center gap-1.5 font-label-md text-label-md text-on-surface-variant">
                        <span className={cn('h-2.5 w-2.5 rounded-full', x.color)} />
                        {x.label} {s.split![x.key]}%
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="font-body-md text-body-md text-on-surface-variant">No protein, carbs or fat were logged in this period.</p>
              )}
            </Card>

            <Card className="!rounded-xl !p-space-lg" aria-label="Day of the week">
              <SectionHeader icon="calendar_view_week" accent="lavender" title="Calories by day of the week" />
              <Chart title="Average calories by weekday (estimated)" unit="kcal" points={s.weekday.map((d) => ({ label: d.label, value: d.kcal }))} />
            </Card>
          </div>

          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Meal timing">
              <SectionHeader icon="schedule" accent="mist" title="Meal timing" />
              <ul className="grid grid-cols-2 gap-2">
                {MEAL_TYPES.map((t) => (
                  <li key={t} className="flex items-baseline justify-between rounded-2xl bg-surface-container-low px-3 py-2">
                    <span className="font-label-md text-label-md text-secondary">{MEAL_LABEL[t]}</span>
                    <span className="font-title-md text-title-md font-bold text-on-surface">{s.timing.perType[t]}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 font-body-md text-body-md text-on-surface-variant">
                About {s.timing.perDayAvg} meals on a logged day.{' '}
                {s.timing.timed === 0 ? 'Add a time when you log a meal to see late-evening patterns.' : `${s.timing.late} of ${s.timing.timed} timed meals were at or after 9 pm.`}
              </p>
            </Card>

            <Card className="!rounded-xl !p-space-lg" aria-label="Most logged foods">
              <SectionHeader icon="restaurant_menu" accent="peach" title="Most logged foods" />
              <ol className="flex flex-col gap-1.5">
                {s.topFoods.map((f) => (
                  <li key={f.key} className="flex items-center justify-between gap-2 rounded-2xl bg-surface-container-low px-3 py-2">
                    <span className="truncate font-label-lg text-label-lg text-on-surface">{f.name}</span>
                    <span className="flex-shrink-0 font-label-md text-label-md text-secondary">{f.count}×</span>
                  </li>
                ))}
              </ol>
            </Card>

            <Card className="!rounded-xl !p-space-lg" aria-label="Hydration consistency">
              <SectionHeader icon="water_drop" accent="mist" title="Hydration" right={<span className="font-label-md text-label-md text-secondary">Goal {goal.toLocaleString()} ml</span>} />
              {s.hydration.daysWithWater === 0 ? (
                <p className="font-body-md text-body-md text-on-surface-variant">No water logged in this period.</p>
              ) : (
                <>
                  <p className="mb-2 font-body-md text-body-md text-on-surface" data-testid="water-met">
                    Goal reached on {s.hydration.daysGoalMet} of {s.days.length} days
                    {s.hydration.avgMl !== null ? `, about ${s.hydration.avgMl.toLocaleString()} ml on days you logged water` : ''}.
                  </p>
                  <Chart
                    title="Water per day"
                    unit="ml"
                    max={Math.max(goal, ...s.hydration.series.map((d) => d.ml))}
                    points={s.hydration.series.map((d) => ({ label: shortDay(d.date), value: d.ml > 0 ? d.ml : null }))}
                  />
                </>
              )}
            </Card>

            <Card className="!rounded-xl !p-space-lg" aria-label="Fibre">
              <SectionHeader icon="grass" accent="sage" title="Fibre" />
              <p className="font-body-md text-body-md text-on-surface">
                {s.avg ? `About ${s.avg.fiber} g a day on logged days, against a ~${m.targets.fiber} g guide.` : 'Nothing logged yet.'}
              </p>
            </Card>
          </div>
        </div>
      )}
    </>
  )
}
