import { useId, useState } from 'react'
import { Icon } from '../ui'

interface Props {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  hint?: string
  error?: string | null
  autoFocus?: boolean
  disabled?: boolean
}

/** A labelled password box with a Show / Hide button. Values are never logged or stored. */
export function PasswordField({ label, value, onChange, autoComplete, hint, error, autoFocus, disabled }: Props) {
  const id = useId()
  const [shown, setShown] = useState(false)
  const hintId = `${id}-hint`
  const errId = `${id}-error`
  const describedBy = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          disabled={disabled}
          maxLength={200}
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`h-[52px] w-full rounded-2xl border bg-surface-container-lowest pl-4 pr-14 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none ${error ? 'border-error' : 'border-hairline'}`}
        />
        <button
          type="button"
          aria-label={`${shown ? 'Hide' : 'Show'} ${label}`}
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
          className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Icon name={shown ? 'visibility_off' : 'visibility'} className="text-[22px]" />
        </button>
      </div>
      {hint && (
        <p id={hintId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}

export const PASSWORD_RULE = 'Use 4 to 64 characters.'

/** Client-side length rule (4-64 characters after trimming). Null when fine. */
export function passwordRuleError(value: string): string | null {
  const n = value.trim().length
  return n < 4 || n > 64 ? PASSWORD_RULE : null
}
