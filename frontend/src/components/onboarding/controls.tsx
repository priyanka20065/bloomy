import { useId, useState, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Icon } from '../ui/Icon'

export function Toggle({ checked, onChange, label, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex w-full items-center justify-between gap-3 rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 text-left transition-colors disabled:opacity-50',
        checked && 'border-primary-container bg-surface-container-low',
      )}
    >
      <span className="min-w-0">
        <span className="block font-label-lg text-label-lg text-on-surface">{label}</span>
        {hint && <span className="block font-body-sm text-body-sm text-on-surface-variant">{hint}</span>}
      </span>
      <span aria-hidden="true" className={cn('relative h-6 w-11 flex-shrink-0 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-surface-container-highest')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

export function Stepper({ label, value, min, max, onChange, unit, error }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; unit: string; error?: string }) {
  const id = useId()
  const btn = 'flex h-11 w-11 items-center justify-center rounded-full bg-blush text-on-surface transition-transform active:scale-95 disabled:opacity-40'
  return (
    <div>
      <span id={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">{label}</span>
      <div role="group" aria-labelledby={id} className="flex items-center justify-between rounded-2xl border border-hairline bg-surface-container-lowest p-2">
        <button type="button" aria-label={`Decrease ${label}`} className={btn} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
          <Icon name="remove" />
        </button>
        <span className="font-title-md text-title-md text-on-surface" aria-live="polite">
          {value} <span className="font-body-sm text-body-sm text-on-surface-variant">{unit}</span>
        </span>
        <button type="button" aria-label={`Increase ${label}`} className={btn} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
          <Icon name="add" />
        </button>
      </div>
      {error && <p role="alert" className="mt-1 font-body-sm text-body-sm text-error">{error}</p>}
    </div>
  )
}

export function TagInput({ label, tags, onChange, disabled, placeholder }: { label: string; tags: string[]; onChange: (t: string[]) => void; disabled?: boolean; placeholder?: string }) {
  const id = useId()
  const [text, setText] = useState('')
  const add = () => {
    const t = text.trim().slice(0, 60)
    if (t && tags.length < 30 && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...tags, t])
    setText('')
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">{label}</label>
      <div className="flex gap-2">
        <input
          id={id}
          value={text}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              add()
            }
          }}
          className="h-[52px] min-w-0 flex-1 rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none disabled:opacity-50"
        />
        <button type="button" disabled={disabled || !text.trim()} onClick={add} className="h-[52px] rounded-2xl bg-blush px-4 font-label-lg text-label-lg text-on-surface disabled:opacity-50">
          Add
        </button>
      </div>
      {tags.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {tags.map((t) => (
            <li key={t} className="inline-flex items-center gap-1 rounded-full bg-secondary-fixed py-1 pl-3 pr-1 font-label-md text-label-md text-on-secondary-fixed">
              {t}
              <button type="button" disabled={disabled} aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/60">
                <Icon name="close" className="text-[14px]" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function Why({ children }: { children: ReactNode }) {
  return <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">{children}</p>
}

const CONFETTI = ['🌸', '✨', '🎀', '🌷', '💗', '🌼']
export function Confetti() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      {Array.from({ length: 24 }, (_, i) => (
        <span
          key={i}
          className="animate-bloom-confetti absolute top-0 text-2xl"
          style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 8) * 0.25}s`, animationDuration: `${3 + (i % 5) * 0.5}s` }}
        >
          {CONFETTI[i % CONFETTI.length]}
        </span>
      ))}
    </div>
  )
}
