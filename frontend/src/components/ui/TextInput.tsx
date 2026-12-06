import { useId, type InputHTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error?: string
}

export function TextInput({ label, error, className, id, ...rest }: Props) {
  const auto = useId()
  const inputId = id ?? auto
  const errId = `${inputId}-error`
  return (
    <div className={className}>
      <label htmlFor={inputId} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        className={cn(
          'h-[52px] w-full rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none',
          error ? 'border-error' : 'border-hairline',
        )}
        {...rest}
      />
      {error && (
        <p id={errId} role="alert" className="mt-1 font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}
