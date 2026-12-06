import { useId, useState, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { cn } from '../../lib/cn'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'

/** A row of numbered buttons (a radio group). Pressing the chosen number again clears the answer. */
export function ScaleField({ label, hint, min, max, value, onChange }: { label: string; hint: string; min: number; max: number; value: number | undefined; onChange: (v: number | undefined) => void }) {
  const n = Array.from({ length: max - min + 1 }, (_, i) => min + i)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-label-lg text-label-lg text-on-surface">{label}</span>
        <span className="font-label-sm text-label-sm text-secondary">{hint}</span>
      </div>
      <div role="radiogroup" aria-label={label} className="flex gap-1.5">
        {n.map((v) => {
          const on = value === v
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${label}: ${v}`}
              onClick={() => onChange(on ? undefined : v)}
              className={cn(
                'h-10 min-w-10 flex-1 rounded-full border font-label-lg text-label-lg transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                on ? 'border-primary-container bg-primary-container font-bold text-on-primary-container' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
              )}
            >
              {v}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function TextAreaField({ label, error, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        rows={3}
        className={cn(
          'w-full rounded-2xl border bg-surface-container-lowest px-4 py-3 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none',
          error ? 'border-error' : 'border-hairline',
        )}
        {...rest}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}

export function SelectField({ label, value, onChange, children, error }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode; error?: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      <select
        id={id}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        className="h-[52px] w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
      >
        {children}
      </select>
      {error && (
        <p role="alert" className="mt-1 font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}

/** Delete button that asks once before it deletes. */
export function ConfirmDelete({ what, onConfirm }: { what: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <PillButton variant="compactWhite" icon="delete" aria-label={`Delete ${what}`} onClick={() => setAsking(true)}>
        Delete
      </PillButton>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <PillButton variant="dark" aria-label={`Confirm delete ${what}`} onClick={onConfirm}>
        Confirm delete
      </PillButton>
      <PillButton variant="compactWhite" onClick={() => setAsking(false)}>
        Cancel
      </PillButton>
    </span>
  )
}

export function Disclaimer({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('flex items-start gap-1.5 text-on-surface-variant/80', className)}>
      <Icon name="info" className="mt-0.5 shrink-0 text-[14px] text-secondary" />
      <span className="text-[12px] leading-snug">{children}</span>
    </p>
  )
}

/** A number that must be blank or inside [min, max]. Returns the error text, or null when fine. */
export function checkNumber(raw: string, label: string, min: number, max: number, integer: boolean): string | null {
  if (!raw.trim()) return null
  const n = Number(raw)
  if (!Number.isFinite(n)) return `${label} must be a number`
  if (n < min || n > max) return `${label} must be between ${min} and ${max}`
  if (integer && !Number.isInteger(n)) return `${label} must be a whole number`
  return null
}
