import { useEffect, useState } from 'react'
import type { Food } from '../../data/foods'
import { cn } from '../../lib/cn'
import { confidenceLevel, confidencePct } from '../../lib/foodScan'
import { LIMITS, itemFromFood, scaleMacros, type Macros, type MealItem } from '../../lib/nutrition'
import { Icon } from '../ui/Icon'
import { FoodSearch } from './FoodSearch'

/** A food in the scanner result. `base` holds per-serving values so repeated portion edits do not drift through rounding. */
export interface ScanRow {
  key: number
  item: MealItem
  base: Macros
  baseGrams?: number
  /** 0..1, only for foods the AI proposed. */
  confidence?: number
  servingLabel?: string
}

export const rowFromFood = (key: number, f: Food, servings = 1): ScanRow => ({ key, item: itemFromFood(f, servings), base: f, baseGrams: f.grams })

/** Same row at a new number of servings. */
export function withServings(r: ScanRow, n: number): ScanRow {
  return {
    ...r,
    item: { ...r.item, servings: n, ...scaleMacros(r.base, n), ...(r.baseGrams ? { grams: Math.round(r.baseGrams * n) } : {}) },
  }
}

/** Number box that keeps what is typed and only reports values inside [min, max]. */
function NumBox({ label, value, min, max, step, onValid }: { label: string; value: number; min: number; max: number; step: number; onValid: (n: number) => void }) {
  const [raw, setRaw] = useState(String(value))
  useEffect(() => {
    if (Number(raw) !== value) setRaw(String(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  const n = Number(raw)
  const ok = raw.trim() !== '' && Number.isFinite(n) && n >= min && n <= max
  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      max={max}
      aria-label={label}
      aria-invalid={ok ? undefined : true}
      value={raw}
      onChange={(e) => {
        setRaw(e.target.value)
        const v = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) onValid(v)
      }}
      className="h-9 w-20 rounded-xl border border-hairline bg-surface-container-lowest px-2 text-center font-label-lg text-label-lg text-on-surface focus:border-primary-container focus:outline-none aria-[invalid=true]:border-error"
    />
  )
}

const LEVEL_CLASS = { high: 'bg-tertiary-container text-on-tertiary-container', medium: 'bg-secondary-container text-on-secondary-container', low: 'bg-error-container text-on-error-container' } as const

export function ScanItemRow({ row, onChange, onSwap, onRemove }: { row: ScanRow; onChange: (r: ScanRow) => void; onSwap: (f: Food) => void; onRemove: () => void }) {
  const { item } = row
  const [swapping, setSwapping] = useState(false)
  const label = item.name || 'food'
  const level = row.confidence === undefined ? null : confidenceLevel(row.confidence)
  const minG = row.baseGrams ? Math.max(1, Math.round(row.baseGrams * LIMITS.servingsMin)) : 0
  return (
    <li className="flex flex-col gap-2 rounded-2xl bg-surface-container-low p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <input
            aria-label={`Name of ${label}`}
            value={item.name}
            maxLength={LIMITS.nameMax}
            onChange={(e) => onChange({ ...row, item: { ...item, name: e.target.value } })}
            className="h-10 w-full rounded-xl border border-hairline bg-surface-container-lowest px-3 font-label-lg text-label-lg text-on-surface focus:border-primary-container focus:outline-none"
          />
          {row.servingLabel && <p className="mt-1 font-body-sm text-body-sm text-secondary">Seen as: {row.servingLabel}</p>}
        </div>
        <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-secondary hover:bg-surface-container-high">
          <Icon name="close" className="text-[20px]" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex items-center gap-1.5 font-label-md text-label-md text-on-surface-variant">
          Servings
          <NumBox label={`Servings of ${label}`} value={item.servings} min={LIMITS.servingsMin} max={LIMITS.servingsMax} step={0.25} onValid={(n) => onChange(withServings(row, n))} />
        </label>
        {row.baseGrams ? (
          <label className="flex items-center gap-1.5 font-label-md text-label-md text-on-surface-variant">
            Grams
            <NumBox
              label={`Grams of ${label}`}
              value={item.grams ?? Math.round(row.baseGrams * item.servings)}
              min={minG}
              max={Math.round(row.baseGrams * LIMITS.servingsMax)}
              step={5}
              onValid={(g) => onChange(withServings(row, Math.round((g / row.baseGrams!) * 100) / 100))}
            />
          </label>
        ) : null}
        {level && row.confidence !== undefined && (
          <span className={cn('rounded-full px-2.5 py-0.5 font-label-sm text-label-sm font-semibold', LEVEL_CLASS[level])}>
            Confidence {confidencePct(row.confidence)}% ({level})
          </span>
        )}
      </div>
      <p className="font-label-md text-label-md text-on-surface-variant">
        ~{item.kcal} kcal · Protein {item.protein} g · Carbs {item.carbs} g · Fat {item.fat} g · Fibre {item.fiber} g
      </p>
      <div>
        <button type="button" aria-expanded={swapping} onClick={() => setSwapping((s) => !s)} className="inline-flex items-center gap-1 font-label-md text-label-md font-bold text-primary hover:underline">
          <Icon name="swap_horiz" className="text-[16px]" />
          {swapping ? 'Cancel swap' : `Swap ${label} for a database match`}
        </button>
        {swapping && (
          <div className="mt-2">
            <FoodSearch
              label={`Database match for ${label}`}
              initialQuery={item.name}
              autoFocus
              onPick={(f) => {
                onSwap(f)
                setSwapping(false)
              }}
            />
          </div>
        )}
      </div>
    </li>
  )
}
