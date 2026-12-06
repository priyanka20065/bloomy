import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '../../lib/cn'

export interface RadioOption<T> {
  value: T
  label: string
  content: ReactNode
  /** Extra classes applied when this option is not selected (e.g. a pastel tint). */
  tint?: string
}

interface Props<T extends string | number> {
  label: string
  value: T | undefined
  options: readonly RadioOption<T>[]
  onChange: (v: T | undefined) => void
  /** Pressing the chosen option again clears the answer. */
  allowClear?: boolean
  className?: string
  itemClass?: string
}

/** Accessible radio group made of buttons. Arrow keys move and select; only the chosen (or first) option is in the tab order. */
export function RadioGroup<T extends string | number>({ label, value, options, onChange, allowClear, className, itemClass }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null)
  const idx = options.findIndex((o) => o.value === value)
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!next) return
    e.preventDefault()
    const i = (Math.max(idx, 0) + next + options.length) % options.length
    onChange(options[i].value)
    ref.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[i]?.focus()
  }
  return (
    <div ref={ref} role="radiogroup" aria-label={label} onKeyDown={onKey} className={className}>
      {options.map((o, i) => {
        const on = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.label}
            tabIndex={on || (idx < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(on && allowClear ? undefined : o.value)}
            className={cn(
              'min-w-0 border transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              on ? 'border-primary bg-primary-container font-bold text-on-primary-container shadow-glow-sm' : cn('border-hairline text-on-surface-variant', o.tint ?? 'bg-surface-container-lowest'),
              itemClass,
            )}
          >
            {o.content}
          </button>
        )
      })}
    </div>
  )
}
