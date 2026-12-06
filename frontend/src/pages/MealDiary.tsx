/**
 * Meal Diary at /nutrition/meal-diary: pick a day, log foods from the database or by hand, fix portions and names,
 * and see the day against simple targets. All nutrition numbers are estimates.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Card, EmptyState, ErrorState, Icon, LoadingState, PillButton, SectionHeader } from '../components/ui'
import { FoodSearch } from '../components/nutrition/FoodSearch'
import { MacroSummary } from '../components/nutrition/MacroSummary'
import { MealEditor } from '../components/nutrition/MealEditor'
import { draftFromState } from '../components/nutrition/openMealEditor'
import { Chart } from '../components/wellness/Chart'
import { ConfirmDelete, Disclaimer, SelectField } from '../components/wellness/Fields'
import { WaitingBadge } from '../components/offline/WaitingBadge'
import { itemFromFood } from '../lib/nutrition'
import { addDays, parseISO, toISO } from '../lib/dates'
import { useMeals, type MealRecord } from '../lib/hooks/useMeals'
import { useOptionalOffline } from '../lib/offline/OfflineProvider'
import {
  MEAL_ICON,
  MEAL_LABEL,
  MEAL_TYPES,
  ZERO_MACROS,
  daySeries,
  frequentFoods,
  guessMealType,
  parseMeal,
  scaleMacros,
  type MealData,
  type MealDraft,
  type MealType,
} from '../lib/nutrition'

type EditorState = { mode: 'new'; draft: MealDraft; query?: string } | { mode: 'edit'; id: string; date: string; draft: MealDraft }

const fmtDay = (iso: string, opts: Intl.DateTimeFormatOptions) => parseISO(iso).toLocaleDateString(undefined, opts)

function MealSummary({ d }: { d: MealData }) {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-title-md text-title-md text-on-surface">{d.name}</p>
          <p className="truncate font-body-sm text-body-sm text-secondary">
            {d.items.length > 1 ? `${d.items.length} foods: ${d.items.map((i) => i.name).join(', ')}` : `${d.items[0]?.servings ?? 1} × serving`}
            {d.time ? ` · ${d.time}` : ''}
          </p>
        </div>
        <span className="flex-shrink-0 font-label-lg text-label-lg font-semibold text-tertiary">~{d.kcal} kcal</span>
      </div>
      <p className="font-label-sm text-label-sm text-outline">
        Protein {d.protein} g · Carbs {d.carbs} g · Fat {d.fat} g · Fibre {d.fiber} g (est.)
      </p>
    </>
  )
}

function MealRow({ meal, onEdit, onDelete }: { meal: MealRecord; onEdit: () => void; onDelete: () => void }) {
  const d = meal.data
  return (
    <li className="flex flex-col gap-1 rounded-2xl bg-surface-container-low p-3">
      <MealSummary d={d} />
      <div className="flex gap-2 pt-1">
        <PillButton variant="compactWhite" icon="edit" aria-label={`Edit ${d.name}`} onClick={onEdit}>
          Edit
        </PillButton>
        <ConfirmDelete what={d.name} onConfirm={onDelete} />
      </div>
    </li>
  )
}

/** A meal still queued on this device: same card as a saved meal, marked and with no edit or delete until it syncs. */
function WaitingMealRow({ d }: { d: MealData }) {
  return (
    <li data-testid="waiting-entry" className="flex flex-col gap-1 rounded-2xl bg-surface-container-low p-3">
      <MealSummary d={d} />
      <div className="flex pt-1">
        <WaitingBadge />
      </div>
    </li>
  )
}

interface WaitingMeal {
  clientId: string
  data: MealData
}

export function MealDiary() {
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [selected, setSelected] = useState(() => toISO(new Date()))
  const m = useMeals(selected)
  const { today } = m
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [busy, setBusy] = useState(false)
  const [quickType, setQuickType] = useState<MealType>(() => guessMealType())

  // Entry points: a scanner draft in router state, or ?q=roti from the Nutrition tab chips.
  const entered = useRef(false)
  useEffect(() => {
    if (entered.current) return
    entered.current = true
    const draft = draftFromState(location.state)
    const q = params.get('q')
    if (draft) {
      if (draft.date && draft.date <= today) setSelected(draft.date)
      setEditor({ mode: 'new', draft })
      navigate(location.pathname, { replace: true, state: null })
    } else if (q) {
      setEditor({ mode: 'new', draft: { mealType: guessMealType(), items: [], source: 'database' }, query: q.slice(0, 60) })
      setParams({}, { replace: true })
    }
  }, [location, navigate, params, setParams, today])

  const dayMeals = useMemo(() => m.meals.filter((r) => r.date === selected), [m.meals, selected])

  // Meals queued on this device for the selected day (Req 13.1). They are listed but not counted in any
  // total until they sync; one already loaded as a confirmed record (same clientId) is not shown twice.
  const offline = useOptionalOffline()
  const dayWaiting = useMemo<WaitingMeal[]>(() => {
    if (!offline) return []
    const confirmed = new Set(m.meals.flatMap((r) => (r.clientId ? [r.clientId] : [])))
    return offline.waiting('meal', selected).flatMap((e) => {
      const data = confirmed.has(e.clientId) ? null : parseMeal(e.data)
      return data ? [{ clientId: e.clientId, data }] : []
    })
  }, [offline, m.meals, selected])

  // When Replay confirms a meal its clientId leaves the queue: reload so the confirmed record replaces it (Req 13.3).
  // Only a removal for the same signed-in user counts; a sign-out or user switch empties the list without a reload.
  const offlineEntries = offline?.entries
  const offlineUser = offline?.userId ?? null
  const { reload } = m
  const prevWaiting = useRef<{ userId: string | null; ids: Set<string> }>({ userId: null, ids: new Set() })
  useEffect(() => {
    const ids = new Set((offlineEntries ?? []).filter((e) => e.type === 'meal').map((e) => e.clientId))
    const prev = prevWaiting.current
    prevWaiting.current = { userId: offlineUser, ids }
    if (!offlineUser || prev.userId !== offlineUser) return
    for (const id of prev.ids) {
      if (!ids.has(id)) {
        void reload()
        return
      }
    }
  }, [offlineEntries, offlineUser, reload])

  const totals = m.byDate.get(selected) ?? { date: selected, meals: 0, ...ZERO_MACROS }
  const frequent = useMemo(() => frequentFoods(m.meals, 8), [m.meals])
  const week = useMemo(() => daySeries(m.byDate, today, 7), [m.byDate, today])
  const shift = (n: number) => {
    const next = toISO(addDays(parseISO(selected), n))
    if (next <= today) setSelected(next)
  }
  const dayLabel = selected === today ? 'Today' : fmtDay(selected, { weekday: 'long', day: 'numeric', month: 'short' })

  const closeEditor = () => setEditor(null)
  const save = async (d: MealDraft) => {
    if (!editor) return
    setBusy(true)
    const saved = editor.mode === 'edit' ? await m.save(editor.id, editor.date, d) : await m.log(d, d.date ?? selected)
    setBusy(false)
    if (saved) setEditor(null)
  }
  const openEdit = (r: MealRecord) =>
    setEditor({
      mode: 'edit',
      id: r.id,
      date: r.date ?? selected,
      draft: {
        mealType: r.data.mealType,
        name: r.data.name === r.data.items.map((i) => i.name).join(', ') ? undefined : r.data.name,
        items: r.data.items,
        source: r.data.source,
        time: r.data.time,
        notes: r.data.notes,
      },
    })
  const quickAdd = (f: (typeof frequent)[number]) =>
    m.log({ mealType: quickType, items: [{ ...(f.foodId ? { foodId: f.foodId } : {}), name: f.name, servings: 1, ...scaleMacros(f.per, 1) }], source: f.foodId ? 'database' : 'manual' }, selected)

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Meal Diary</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Log what you ate and see how the day adds up.</p>
        <Disclaimer className="mt-2">Calories and nutrients are estimates, not medical advice. Targets are simple defaults ({Math.round(m.targets.kcal)} kcal a day).</Disclaimer>
      </div>

      <nav aria-label="Choose day" className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Previous day" onClick={() => shift(-1)} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-container-lowest shadow-sm hover:bg-surface-container-high">
          <Icon name="chevron_left" className="text-[22px]" />
        </button>
        <h3 className="min-w-[8rem] text-center font-title-md text-title-md text-on-surface" aria-live="polite" data-testid="day-label">
          {dayLabel}
        </h3>
        <button type="button" aria-label="Next day" disabled={selected >= today} onClick={() => shift(1)} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-container-lowest shadow-sm hover:bg-surface-container-high disabled:opacity-40">
          <Icon name="chevron_right" className="text-[22px]" />
        </button>
        <input
          type="date"
          aria-label="Pick a date"
          value={selected}
          max={today}
          onChange={(e) => e.target.value && e.target.value <= today && setSelected(e.target.value)}
          className="h-11 rounded-full border border-hairline bg-surface-container-lowest px-4 font-label-lg text-label-lg text-on-surface focus:border-primary-container focus:outline-none"
        />
        {selected !== today && (
          <PillButton variant="compactWhite" onClick={() => setSelected(today)}>
            Back to today
          </PillButton>
        )}
      </nav>

      {m.error ? (
        <ErrorState message={`Could not load your meals. ${m.error}`} onRetry={() => void m.reload()} />
      ) : m.loading ? (
        <LoadingState message="Opening your diary..." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Day totals">
              <SectionHeader icon="donut_large" accent="peach" title={`${dayLabel}, so far`} />
              <MacroSummary totals={totals} targets={m.targets} />
              {dayWaiting.length > 0 && (
                <p className="mt-3 font-body-sm text-body-sm text-on-surface-variant" data-testid="waiting-totals-note">
                  {dayWaiting.length === 1
                    ? '1 meal saved on this device is not in these totals until it syncs.'
                    : `${dayWaiting.length} meals saved on this device are not in these totals until they sync.`}
                </p>
              )}
            </Card>
            {MEAL_TYPES.map((t) => {
              const list = dayMeals.filter((r) => r.data.mealType === t)
              const waitingList = dayWaiting.filter((w) => w.data.mealType === t)
              const kcal = list.reduce((s, r) => s + r.data.kcal, 0)
              return (
                <Card key={t} className="!rounded-xl !p-space-lg" aria-label={MEAL_LABEL[t]}>
                  <SectionHeader
                    icon={MEAL_ICON[t]}
                    accent="rose"
                    title={MEAL_LABEL[t]}
                    right={<span className="font-label-lg text-label-lg text-secondary">~{Math.round(kcal)} kcal</span>}
                  />
                  {list.length === 0 && waitingList.length === 0 ? (
                    <p className="mb-3 font-body-md text-body-md text-on-surface-variant">Nothing logged for {MEAL_LABEL[t].toLowerCase()} yet.</p>
                  ) : (
                    <ul className="mb-3 flex flex-col gap-2">
                      {waitingList.map((w) => (
                        <WaitingMealRow key={`waiting-${w.clientId}`} d={w.data} />
                      ))}
                      {list.map((r) => (
                        <MealRow key={r.id} meal={r} onEdit={() => openEdit(r)} onDelete={() => void m.remove(r.id)} />
                      ))}
                    </ul>
                  )}
                  <PillButton variant="compact" icon="add" aria-label={`Add food to ${MEAL_LABEL[t]}`} onClick={() => setEditor({ mode: 'new', draft: { mealType: t, items: [], source: 'manual' } })}>
                    Add food
                  </PillButton>
                </Card>
              )
            })}
          </div>
          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Quick add">
              <SectionHeader icon="bolt" accent="sage" title="Quick add" />
              <div className="flex flex-col gap-space-sm">
                <FoodSearch
                  label="Find a food"
                  onPick={(f) => void m.log({ mealType: quickType, items: [itemFromFood(f, 1)], source: 'database' }, selected)}
                />
                <SelectField label="Add to" value={quickType} onChange={(v) => setQuickType(v as MealType)}>
                  {MEAL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {MEAL_LABEL[t]}
                    </option>
                  ))}
                </SelectField>
                {frequent.length === 0 ? (
                  <p className="font-body-sm text-body-sm text-on-surface-variant">Foods you log often will show up here for one-tap adding.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5" aria-label="Recent and frequent foods">
                    {frequent.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        aria-label={`Quick add ${f.name} to ${MEAL_LABEL[quickType]}`}
                        onClick={() => void quickAdd(f)}
                        className="h-8 rounded-full border border-hairline bg-surface-container-lowest px-3 font-label-md text-label-md text-on-surface-variant hover:bg-surface-container-high"
                      >
                        + {f.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </Card>
            <Card className="!rounded-xl !p-space-lg" aria-label="Last 7 days">
              <SectionHeader icon="history" accent="lavender" title="Last 7 days" />
              <ul className="flex flex-col gap-1.5">
                {[...week].reverse().map((d) => (
                  <li key={d.date}>
                    <button
                      type="button"
                      aria-label={`Open ${fmtDay(d.date, { weekday: 'long', day: 'numeric', month: 'short' })}`}
                      onClick={() => setSelected(d.date)}
                      className="flex w-full items-center justify-between gap-2 rounded-2xl bg-surface-container-low px-3 py-2 text-left hover:bg-surface-container"
                    >
                      <span className="font-label-lg text-label-lg text-on-surface">{d.date === today ? 'Today' : fmtDay(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                      <span className="font-label-md text-label-md text-secondary">{d.meals === 0 ? 'No meals' : `~${d.kcal} kcal · ${d.meals} ${d.meals === 1 ? 'meal' : 'meals'}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {week.every((d) => d.meals === 0) && <p className="mt-2 font-body-sm text-body-sm text-on-surface-variant">Your week fills in as you log meals.</p>}
            </Card>
            <Card className="!rounded-xl !p-space-lg" aria-label="Weekly chart">
              <SectionHeader icon="bar_chart" accent="plum" title="This week" />
              <Chart title="Calories per day (estimated)" unit="kcal" points={week.map((d) => ({ label: fmtDay(d.date, { weekday: 'short' }), value: d.meals ? d.kcal : null }))} />
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                {(['protein', 'carbs', 'fat'] as const).map((k) => (
                  <Chart key={k} title={`${k === 'protein' ? 'Protein' : k === 'carbs' ? 'Carbs' : 'Fat'} per day (estimated)`} unit="g" points={week.map((d) => ({ label: fmtDay(d.date, { weekday: 'short' }), value: d.meals ? d[k] : null }))} />
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}
      {!m.loading && !m.error && m.meals.length === 0 && dayWaiting.length === 0 && (
        <EmptyState bunny={false} title="Your diary is empty" description="Use Add food on any meal, or search above, to log your first meal." />
      )}
      {editor && (
        <MealEditor
          key={editor.mode === 'edit' ? editor.id : 'new'}
          draft={editor.draft}
          mode={editor.mode}
          initialQuery={editor.mode === 'new' ? editor.query : undefined}
          frequent={frequent}
          busy={busy}
          onSave={(d) => void save(d)}
          onClose={closeEditor}
        />
      )}
    </>
  )
}
