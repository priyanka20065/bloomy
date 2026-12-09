import { useEffect, useRef, useState } from 'react'
import type { Food } from '../../data/foods'
import {
  LIMITS,
  MEAL_LABEL,
  MEAL_TYPES,
  itemFromFood,
  mealTitle,
  perServing,
  scaleMacros,
  sumMacros,
  type Frequent,
  type Macros,
  type MealDraft,
  type MealItem,
  type MealType,
} from '../../lib/nutrition'
import { Disclaimer, SelectField, TextAreaField, checkNumber } from '../wellness/Fields'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'
import { TextInput } from '../ui/TextInput'
import { FoodSearch } from './FoodSearch'

interface Row {
  key: number
  item: MealItem
  /** Per-serving values the item is scaled from, so repeated portion changes do not drift through rounding. */
  base: Macros
}

const MANUAL_FIELDS = [
  { key: 'kcal', label: 'Calories (kcal)', max: LIMITS.itemKcalMax, integer: true },
  { key: 'protein', label: 'Protein (g)', max: LIMITS.itemMacroMax, integer: false },
  { key: 'carbs', label: 'Carbs (g)', max: LIMITS.itemMacroMax, integer: false },
  { key: 'fat', label: 'Fat (g)', max: LIMITS.itemMacroMax, integer: false },
  { key: 'fiber', label: 'Fibre (g)', max: LIMITS.itemMacroMax, integer: false },
] as const
type ManualKey = (typeof MANUAL_FIELDS)[number]['key']
const EMPTY_MANUAL: Record<'name' | ManualKey, string> = { name: '', kcal: '', protein: '', carbs: '', fat: '', fiber: '' }

function ItemRow({ row, onServings, onName, onRemove }: { row: Row; onServings: (n: number) => void; onName: (s: string) => void; onRemove: () => void }) {
  const { item } = row
  const [raw, setRaw] = useState(String(item.servings))
  useEffect(() => {
    if (Number(raw) !== item.servings) setRaw(String(item.servings))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.servings])
  const n = Number(raw)
  const valid = raw.trim() !== '' && Number.isFinite(n) && n >= LIMITS.servingsMin && n <= LIMITS.servingsMax
  const step = (d: number) => onServings(Math.min(LIMITS.servingsMax, Math.max(LIMITS.servingsMin, Math.round((item.servings + d) * 4) / 4)))
  return (
    <li className="flex flex-col gap-2 rounded-2xl bg-surface-container-low p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor={`item-name-${row.key}`}>
            Name of food {row.key}
          </label>
          <input
            id={`item-name-${row.key}`}
            value={item.name}
            maxLength={LIMITS.nameMax}
            onChange={(e) => onName(e.target.value)}
            className="h-10 w-full rounded-xl border border-hairline bg-surface-container-lowest px-3 font-label-lg text-label-lg text-on-surface focus:border-primary-container focus:outline-none"
          />
        </div>
        <button type="button" aria-label={`Remove ${item.name || 'food'}`} onClick={onRemove} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-secondary hover:bg-surface-container-high">
          <Icon name="close" className="text-[20px]" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1" role="group" aria-label={`Servings of ${item.name || 'food'}`}>
          <button type="button" aria-label={`Fewer servings of ${item.name || 'food'}`} onClick={() => step(-0.5)} className="h-9 w-9 rounded-full bg-surface-container-lowest shadow-sm">
            −
          </button>
          <input
            type="number"
            inputMode="decimal"
            step="0.25"
            min={LIMITS.servingsMin}
            max={LIMITS.servingsMax}
            aria-label={`Servings of ${item.name || 'food'}`}
            aria-invalid={valid ? undefined : true}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value)
              const v = Number(e.target.value)
              if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= LIMITS.servingsMin && v <= LIMITS.servingsMax) onServings(v)
            }}
            className="h-9 w-20 rounded-xl border border-hairline bg-surface-container-lowest px-2 text-center font-label-lg text-label-lg text-on-surface focus:border-primary-container focus:outline-none"
          />
          <button type="button" aria-label={`More servings of ${item.name || 'food'}`} onClick={() => step(0.5)} className="h-9 w-9 rounded-full bg-surface-container-lowest shadow-sm">
            +
          </button>
        </div>
        <span className="font-label-md text-label-md text-on-surface-variant">
          ~{item.kcal} kcal · P {item.protein} · C {item.carbs} · F {item.fat}
        </span>
      </div>
      {!valid && (
        <p role="alert" className="font-body-sm text-body-sm text-error">
          Servings must be between {LIMITS.servingsMin} and {LIMITS.servingsMax}.
        </p>
      )}
    </li>
  )
}

/**
 * Dialog to build or fix one meal: pick foods from the database, add one by hand, change portions, rename, remove.
 * Used for new meals, for editing a logged meal, and for a scanner result (`openMealEditor`).
 */
export function MealEditor({
  draft,
  mode,
  initialQuery = '',
  frequent,
  busy,
  onSave,
  onClose,
}: {
  draft: MealDraft
  mode: 'new' | 'edit'
  initialQuery?: string
  frequent: Frequent[]
  busy: boolean
  onSave: (d: MealDraft) => void
  onClose: () => void
}) {
  const seq = useRef(0)
  const mk = (item: MealItem, base?: Macros): Row => ({ key: ++seq.current, item, base: base ?? perServing(item) })
  const [rows, setRows] = useState<Row[]>(() => draft.items.map((i) => mk(i)))
  const [mealType, setMealType] = useState<MealType>(draft.mealType)
  const [name, setName] = useState(draft.name ?? '')
  const [time, setTime] = useState(draft.time ?? '')
  const [notes, setNotes] = useState(draft.notes ?? '')
  const [manual, setManual] = useState(EMPTY_MANUAL)
  const [manualErr, setManualErr] = useState<Partial<Record<'name' | ManualKey, string>>>({})
  const [errors, setErrors] = useState<string[]>([])
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panel.current?.focus()
  }, [])

  const items = rows.map((r) => r.item)
  const totals = sumMacros(items)
  const full = rows.length >= LIMITS.maxItems

  const addFood = (f: Food, servings = 1) => {
    if (full) return setErrors([`A meal can hold at most ${LIMITS.maxItems} foods.`])
    setErrors([])
    setRows((l) => [...l, mk(itemFromFood(f, servings), f)])
  }
  const addFrequent = (f: Frequent) => {
    if (full) return setErrors([`A meal can hold at most ${LIMITS.maxItems} foods.`])
    setErrors([])
    setRows((l) => [...l, mk({ ...(f.foodId ? { foodId: f.foodId } : {}), name: f.name, servings: 1, ...scaleMacros(f.per, 1) }, f.per)])
  }
  const setServings = (key: number, n: number) =>
    setRows((l) => l.map((r) => (r.key === key ? { ...r, item: { ...r.item, servings: n, ...scaleMacros(r.base, n), ...(r.item.grams !== undefined ? { grams: Math.round((r.item.grams / (r.item.servings || 1)) * n) } : {}) } } : r)))
  const addManual = () => {
    const err: Partial<Record<'name' | ManualKey, string>> = {}
    if (!manual.name.trim()) err.name = 'Give the food a name'
    for (const f of MANUAL_FIELDS) {
      const e = checkNumber(manual[f.key], f.label.replace(/ \(.*\)/, ''), 0, f.max, f.integer)
      if (e) err[f.key] = e
    }
    if (!manual.kcal.trim()) err.kcal = 'Calories are required (use 0 if none)'
    setManualErr(err)
    if (Object.keys(err).length) return
    if (full) return setErrors([`A meal can hold at most ${LIMITS.maxItems} foods.`])
    const n = (k: ManualKey) => Number(manual[k] || 0)
    const item: MealItem = { name: manual.name.trim(), servings: 1, kcal: n('kcal'), protein: n('protein'), carbs: n('carbs'), fat: n('fat'), fiber: n('fiber') }
    setErrors([])
    setRows((l) => [...l, mk(item)])
    setManual(EMPTY_MANUAL)
  }

  const submit = () => {
    const errs: string[] = []
    if (rows.length === 0) errs.push('Add at least one food.')
    for (const r of rows) {
      const label = r.item.name.trim() || 'A food'
      if (!r.item.name.trim()) errs.push('Every food needs a name.')
      if (r.item.kcal > LIMITS.itemKcalMax) errs.push(`${label}: calories per food can be at most ${LIMITS.itemKcalMax}. Try fewer servings.`)
      if (Math.max(r.item.protein, r.item.carbs, r.item.fat, r.item.fiber) > LIMITS.itemMacroMax) errs.push(`${label}: a nutrient is above ${LIMITS.itemMacroMax} g. Try fewer servings.`)
    }
    setErrors([...new Set(errs)])
    if (errs.length) return
    const anyDb = rows.some((r) => r.item.foodId)
    onSave({
      ...draft,
      mealType,
      name: name.trim() || undefined,
      items,
      source: draft.source === 'scan' ? 'scan' : anyDb ? 'database' : 'manual',
      time: time || undefined,
      notes: notes.trim() || undefined,
    })
  }

  return (
    <div className="fixed inset-0 z-[58] flex items-end justify-center bg-black/40 sm:items-center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="meal-editor-title"
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        className="flex max-h-[92vh] w-full flex-col gap-space-md overflow-y-auto rounded-t-3xl bg-surface p-5 shadow-glow-lg focus:outline-none sm:max-w-xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="meal-editor-title" className="font-headline-sm text-headline-sm text-on-surface">
            {mode === 'edit' ? 'Edit meal' : 'Add food'}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-surface-container-high">
            <Icon name="close" className="text-[22px]" />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
          <SelectField label="Meal" value={mealType} onChange={(v) => setMealType(v as MealType)}>
            {MEAL_TYPES.map((m) => (
              <option key={m} value={m}>
                {MEAL_LABEL[m]}
              </option>
            ))}
          </SelectField>
          <TextInput label="Time (optional)" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        <FoodSearch onPick={(f) => addFood(f)} initialQuery={initialQuery} autoFocus={mode === 'new'} label="Search the food database" />
        {frequent.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Recent and frequent foods">
            <span className="font-label-sm text-label-sm text-secondary">Recent:</span>
            {frequent.slice(0, 6).map((f) => (
              <button key={f.key} type="button" onClick={() => addFrequent(f)} aria-label={`Add recent food ${f.name}`} className="h-8 rounded-full border border-hairline bg-surface-container-lowest px-3 font-label-md text-label-md text-on-surface-variant hover:bg-surface-container-high">
                {f.name}
              </button>
            ))}
          </div>
        )}
        <details className="rounded-2xl bg-surface-container-low p-3">
          <summary className="cursor-pointer font-label-lg text-label-lg text-on-surface">Add a food by hand</summary>
          <div className="mt-3 flex flex-col gap-space-sm">
            <TextInput label="Food name" value={manual.name} error={manualErr.name} maxLength={LIMITS.nameMax} onChange={(e) => setManual({ ...manual, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-space-sm sm:grid-cols-3">
              {MANUAL_FIELDS.map((f) => (
                <TextInput key={f.key} label={f.label} inputMode="decimal" value={manual[f.key]} error={manualErr[f.key]} onChange={(e) => setManual({ ...manual, [f.key]: e.target.value })} />
              ))}
            </div>
            <PillButton variant="compactPlum" icon="add" onClick={addManual} className="self-start">
              Add to meal
            </PillButton>
          </div>
        </details>
        <section aria-label="Foods in this meal" className="flex flex-col gap-2">
          <h3 className="font-title-md text-title-md text-on-surface">In this meal</h3>
          {rows.length === 0 ? (
            <p className="font-body-md text-body-md text-on-surface-variant">Nothing here yet. Search above or add a food by hand.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((r) => (
                <ItemRow
                  key={r.key}
                  row={r}
                  onServings={(n) => setServings(r.key, n)}
                  onName={(s) => setRows((l) => l.map((x) => (x.key === r.key ? { ...x, item: { ...x.item, name: s } } : x)))}
                  onRemove={() => setRows((l) => l.filter((x) => x.key !== r.key))}
                />
              ))}
            </ul>
          )}
          <p className="font-label-lg text-label-lg text-on-surface" data-testid="editor-total">
            Total: ~{totals.kcal} kcal · Protein {totals.protein} g · Carbs {totals.carbs} g · Fat {totals.fat} g · Fibre {totals.fiber} g
          </p>
        </section>
        <TextInput label="Meal name (optional)" value={name} placeholder={rows.length ? mealTitle(items) : 'e.g. Home lunch'} maxLength={LIMITS.nameMax} onChange={(e) => setName(e.target.value)} />
        <TextAreaField label="Notes (optional)" value={notes} maxLength={LIMITS.notesMax} onChange={(e) => setNotes(e.target.value)} />
        <Disclaimer>Calories and nutrients are estimates for typical home portions. Real values depend on the recipe, oil and size.</Disclaimer>
        {errors.length > 0 && (
          <ul role="alert" className="list-disc rounded-2xl bg-error-container p-3 pl-7 font-body-sm text-body-sm text-on-error-container">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <div className="flex justify-end gap-2">
          <PillButton variant="compactWhite" onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton variant="primary" disabled={busy} onClick={submit} className="!py-2">
            {mode === 'edit' ? 'Save changes' : 'Save meal'}
          </PillButton>
        </div>
      </div>
    </div>
  )
}
