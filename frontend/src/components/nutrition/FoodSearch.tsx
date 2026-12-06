import { useId, useState } from 'react'
import { cn } from '../../lib/cn'
import type { Food } from '../../data/foods'
import { searchFoods } from '../../lib/foodSearch'
import { Icon } from '../ui/Icon'

/**
 * Search box for the food database, built as an ARIA combobox: type to filter, Arrow keys move through the list,
 * Enter picks, Escape closes. Values shown are per-serving estimates.
 */
export function FoodSearch({ onPick, initialQuery = '', autoFocus = false, label = 'Search foods' }: { onPick: (f: Food) => void; initialQuery?: string; autoFocus?: boolean; label?: string }) {
  const id = useId()
  const [q, setQ] = useState(initialQuery)
  const [open, setOpen] = useState(initialQuery.trim() !== '')
  const [active, setActive] = useState(0)
  const results = searchFoods(q)
  const show = open && q.trim() !== ''
  const optId = (i: number) => `${id}-opt-${i}`

  const pick = (f: Food) => {
    onPick(f)
    setQ('')
    setOpen(false)
    setActive(0)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((i) => Math.min(results.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && show && results[active]) {
      e.preventDefault()
      pick(results[active])
    } else if (e.key === 'Escape' && show) {
      e.stopPropagation()
      setOpen(false)
    }
  }
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[20px] text-secondary" />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={show}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={show && results[active] ? optId(active) : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          value={q}
          placeholder="Try roti, dal, poha, idli, apple…"
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
            setActive(0)
          }}
          onKeyDown={onKey}
          className="h-[52px] w-full rounded-2xl border border-hairline bg-surface-container-lowest pl-11 pr-4 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none"
        />
      </div>
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={`${label} results`}
        hidden={!show}
        className={cn('mt-1 max-h-72 overflow-y-auto rounded-2xl border border-hairline bg-surface-container-lowest shadow-glow')}
      >
        {results.map((f, i) => (
          <li
            key={f.id}
            id={optId(i)}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(f)}
            onMouseEnter={() => setActive(i)}
            className={cn('flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5', i === active && 'bg-primary-fixed/50')}
          >
            <span className="min-w-0">
              <span className="block truncate font-label-lg text-label-lg text-on-surface">{f.name}</span>
              <span className="block truncate font-body-sm text-body-sm text-secondary">{f.serving}</span>
            </span>
            <span className="flex-shrink-0 font-label-md text-label-md text-on-surface-variant">~{f.kcal} kcal</span>
          </li>
        ))}
      </ul>
      {show && results.length === 0 && (
        <p role="status" className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
          No match for “{q.trim()}”. You can add it by hand below.
        </p>
      )}
    </div>
  )
}
