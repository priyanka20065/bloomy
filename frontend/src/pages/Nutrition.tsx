import { Link, useNavigate } from 'react-router-dom'
import { Card, ErrorState, Icon, PillButton, Skeleton } from '../components/ui'
import { HubTiles } from './HubPage'
import { useChosenConditions } from '../lib/hooks/useChosenConditions'
import { cn } from '../lib/cn'
import { useMeals, type MealRecord } from '../lib/hooks/useMeals'
import { useWater } from '../lib/hooks/useWater'
import { SAMPLE_SCAN } from '../data/sample'
import { INDIAN_CHIPS } from '../data/foods'
import { MEAL_DIARY_PATH } from '../components/nutrition/openMealEditor'
import { MEAL_LABEL, MEAL_TYPES, sumMacros } from '../lib/nutrition'

/** Illustration of what a scan looks like. It is not the person's data and cannot be logged. */
function Scanner() {
  const navigate = useNavigate()
  const s = SAMPLE_SCAN
  return (
    <div className="overflow-hidden rounded-lg bg-surface-container shadow-[0_12px_32px_-6px_rgba(111,87,110,0.12)]">
      <div className="relative h-72 w-full overflow-hidden bg-gradient-to-br from-peach via-blush to-tertiary-fixed">
        <span aria-hidden="true" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-[60%] select-none text-[88px] drop-shadow-md">🥑🍳</span>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-inverse-surface/80 via-transparent to-black/20" />
        <div className="pointer-events-none absolute inset-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 rounded-full bg-surface-container-lowest/80 px-2.5 py-1 shadow-sm backdrop-blur-md">
              <Icon name="auto_awesome" className="text-[14px] text-primary" />
              <span className="font-label-sm text-label-sm text-on-surface">Example</span>
            </div>
          </div>
          <div className="relative flex h-36 w-64 flex-col justify-end self-center rounded-2xl border-2 border-dashed border-primary-container/90 bg-primary/10 p-2.5 backdrop-blur-[2px]">
            <i className="absolute -left-1 -top-1 h-3 w-3 border-l-2 border-t-2 border-primary-fixed" />
            <i className="absolute -right-1 -top-1 h-3 w-3 border-r-2 border-t-2 border-primary-fixed" />
            <i className="absolute -bottom-1 -left-1 h-3 w-3 border-b-2 border-l-2 border-primary-fixed" />
            <i className="absolute -bottom-1 -right-1 h-3 w-3 border-b-2 border-r-2 border-primary-fixed" />
            <div className="rounded-xl bg-surface-container-lowest/90 p-2 text-on-surface shadow-sm backdrop-blur-md">
              <p className="line-clamp-1 font-title-md text-title-md leading-tight">{s.name}</p>
              <p className="truncate font-body-sm text-body-sm text-secondary">{s.detail}</p>
            </div>
          </div>
          <div className="flex items-center justify-center">
            <span className="font-label-sm text-label-sm text-white/90 drop-shadow-md">Example only, not your meal</span>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-space-md bg-surface-container-lowest p-space-md">
        <div>
          <h3 className="font-title-md text-title-md text-on-surface">Snap your meal. Let's understand what's on your plate!</h3>
          <p className="mt-1 font-body-sm text-body-sm text-outline">An example of what a scan shows: about {s.kcal} kcal with protein, carbs and fat. Real scans are estimates you can edit before logging.</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {s.macros.map((m) => (
            <div key={m.label} className="flex flex-col rounded-2xl bg-surface-container-low p-2.5">
              <span className="font-label-sm text-label-sm text-secondary">{m.label}</span>
              <div className="my-1 flex items-baseline gap-0.5">
                <span className="font-headline-sm text-headline-sm text-on-surface">{m.value}</span>
                <span className="font-label-sm text-label-sm text-outline">{m.unit}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high">
                <div className={cn('h-full rounded-full', m.color)} style={{ width: `${Math.min(100, m.pct)}%` }} />
              </div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <PillButton variant="primary" icon="photo_camera" className="!h-12 !py-0" onClick={() => navigate('/nutrition/food-scanner')}>
            Snap a meal
          </PillButton>
          <PillButton variant="micro" icon="photo_library" className="!h-12 !bg-surface-container-high" onClick={() => navigate('/nutrition/food-scanner')}>
            Upload from gallery
          </PillButton>
        </div>
      </div>
    </div>
  )
}function Recipes() {
  return (
    <section className="flex flex-col gap-space-sm" aria-label="Indian and home recipe library">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Icon name="kitchen" className="text-[18px] text-secondary" />
          <h3 className="font-title-md text-title-md text-on-surface">Indian &amp; home recipe library</h3>
        </div>
        <span className="font-label-sm text-label-sm font-bold text-primary">Smart adapted</span>
      </div>
      <p className="font-body-sm text-body-sm text-on-surface-variant">Tap a dish to search the food database (estimates for homestyle portions):</p>
      <div className="no-scrollbar -mx-margin flex items-center gap-2 overflow-x-auto px-margin pb-1 lg:mx-0 lg:flex-wrap lg:px-0">
        {INDIAN_CHIPS.map((r) => (
          <Link
            key={r.name}
            to={`${MEAL_DIARY_PATH}?q=${encodeURIComponent(r.query)}`}
            aria-label={`Search the food database for ${r.name}`}
            className="flex flex-shrink-0 items-center gap-1 rounded-full bg-surface-container-high px-3.5 py-1.5 font-label-md text-label-md text-on-surface transition-colors hover:bg-primary-container"
          >
            <span aria-hidden="true">{r.emoji}</span> {r.name}
          </Link>
        ))}
      </div>
    </section>
  )
}

const WATER_BUTTONS = [
  { ml: 150, icon: 'local_cafe' },
  { ml: 250, icon: 'water_full' },
  { ml: 500, icon: 'local_drink' },
]

function HydrationWidget() {
  const water = useWater()
  const pct = Math.min(100, Math.round((water.total / water.goal) * 100))
  return (
    <div className="relative flex flex-col gap-space-sm overflow-hidden rounded-lg bg-surface-container-low p-space-md shadow-[0_4px_20px_-4px_rgba(239,185,207,0.15)]">
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-6 -right-6 h-32 w-32 rounded-full bg-secondary-fixed/30 blur-xl" />
      <div className="relative flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
            <Icon name="water_drop" filled className="text-[20px]" />
          </div>
          <div>
            <h4 className="font-title-md text-title-md text-on-surface">Mindful hydration</h4>
            <p className="font-body-sm text-body-sm text-secondary">Steady sips through the day</p>
          </div>
        </div>
        <div className="text-right">
          {water.loading ? <Skeleton className="h-5 w-12" /> : <span className="font-headline-sm text-headline-sm text-primary" data-testid="water-total">{water.total.toLocaleString()}</span>}{' '}
          <span className="font-label-sm text-label-sm text-outline">/ {water.goal.toLocaleString()} ml</span>
        </div>
      </div>
      {water.error ? (
        <ErrorState message="Could not load your water log." onRetry={() => void water.reload()} />
      ) : (
        <>
          <div
            role="progressbar"
            aria-label="Water today"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="relative h-3 w-full overflow-hidden rounded-full bg-surface-container-highest p-0.5"
          >
            <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${pct}%` }} />
          </div>
          <div className="relative grid grid-cols-3 gap-2 pt-1">
            {WATER_BUTTONS.map((b) => (
              <button
                key={b.ml}
                type="button"
                onClick={() => void water.addMl(b.ml)}
                className="flex h-9 items-center justify-center gap-1 rounded-full bg-surface-container-lowest font-label-md text-label-md text-on-surface shadow-sm transition-all hover:bg-surface-container-high active:scale-95"
              >
                <Icon name={b.icon} className="text-[16px] text-secondary" />+{b.ml} ml
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function Diary({ meals, targetKcal, kcal, loading, error, reload }: { meals: MealRecord[]; targetKcal: number; kcal: number; loading: boolean; error: string | null; reload: () => Promise<void> }) {
  return (
    <section className="flex flex-col gap-space-md" aria-label="Today's meal diary">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-title-md text-title-md text-on-surface">
          <Icon name="calendar_today" filled className="text-[20px] text-primary" />
          Today's meal diary
        </h3>
        <span className="font-label-md text-label-md text-secondary">
          {loading ? '…' : kcal.toLocaleString()} / ~{targetKcal.toLocaleString()} kcal (est.)
        </span>
      </div>
      {error ? (
        <ErrorState message="Could not load your meals." onRetry={() => void reload()} />
      ) : (
        <div className="relative flex flex-col gap-space-sm">
          <div aria-hidden="true" className="absolute bottom-6 left-6 top-6 -z-0 w-0.5 bg-surface-container-high" />
          {MEAL_TYPES.map((t) => {
            const list = meals.filter((m) => m.data.mealType === t)
            if (list.length === 0) {
              return (
                <Link key={t} to={MEAL_DIARY_PATH} className="relative z-10 flex items-center gap-3 rounded-2xl bg-surface-container-low/70 p-3.5 transition-colors hover:bg-surface-container-low">
                  <div className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-surface-container-high text-secondary">
                    <Icon name="add" className="text-[14px]" />
                  </div>
                  <div className="flex min-w-0 flex-1 items-center justify-between">
                    <div>
                      <span className="font-label-sm text-label-sm text-outline">{MEAL_LABEL[t]}</span>
                      <p className="font-title-md text-title-md text-secondary">+ Log {MEAL_LABEL[t].toLowerCase()}</p>
                    </div>
                    <Icon name="chevron_right" className="text-[20px] text-outline" />
                  </div>
                </Link>
              )
            }
            const sub = list.reduce((s, m) => s + m.data.kcal, 0)
            return (
              <div key={t} className="relative z-10 flex items-start gap-3 rounded-2xl bg-surface-container-lowest p-3.5 shadow-sm">
                <div className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-tertiary-container text-on-tertiary-container">
                  <Icon name="check" className="text-[14px]" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="font-label-sm text-label-sm text-outline">{MEAL_LABEL[t]}</span>
                    <span className="font-label-sm text-label-sm font-semibold text-tertiary">~{Math.round(sub)} kcal</span>
                  </div>
                  <p className="mt-0.5 truncate font-title-md text-title-md text-on-surface">{list.map((m) => m.data.name).join(' · ')}</p>
                  <span className="mt-1 block font-label-sm text-label-sm text-outline">Logged</span>
                </div>
              </div>
            )
          })}
          <Link to={MEAL_DIARY_PATH} className="relative z-10 self-start font-label-lg text-label-lg font-bold text-primary hover:underline">
            Open the full meal diary
          </Link>
        </div>
      )}
    </section>
  )
}
export function Nutrition() {
  const meals = useMeals()
  const pcosChosen = useChosenConditions().includes('pcos')
  const todayMeals = meals.meals.filter((m) => m.date === meals.today)
  const kcal = sumMacros(todayMeals.map((m) => m.data)).kcal
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        <div className="flex flex-col gap-space-lg">
          <div className="flex items-center justify-between pt-space-sm">
            <div className="flex flex-col">
              <span className="flex items-center gap-1 font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                <Icon name="arrow_back_ios_new" filled className="text-[14px] text-primary" />
                Smart meal recognition
              </span>
              <h2 className="font-headline-md text-headline-md text-on-surface">Nutrition sanctuary</h2>
            </div>
            {pcosChosen && (<div className="flex items-center gap-1.5 rounded-full bg-tertiary-container/40 px-3 py-1 text-on-tertiary-container shadow-sm">
              <Icon name="eco" filled className="text-[16px] text-tertiary" />
              <span className="font-label-sm text-label-sm font-semibold">PCOS-aware mode</span>
            </div>)}
          </div>
          <Scanner />
        </div>
        <div className="flex flex-col gap-space-lg">
          <Recipes />
          <HydrationWidget />
          <Diary meals={todayMeals} targetKcal={meals.targets.kcal} kcal={kcal} loading={meals.loading} error={meals.error} reload={meals.reload} />
        </div>
      </div>
      <Card variant="default" className="!rounded-2xl !bg-surface-container !p-space-md !shadow-none">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-container-lowest text-primary shadow-sm">
            <Icon name="favorite" className="text-[22px]" />
          </div>
          <div className="flex-1">
            <p className="font-body-sm text-body-sm text-on-surface">"Nourishing your body isn't about restriction; it's about giving your hormones peace."</p>
            <span className="mt-0.5 block font-label-sm text-label-sm text-secondary">— Bloomly companion</span>
          </div>
        </div>
      </Card>
      <HubTiles tab="nutrition" />
    </>
  )
}
