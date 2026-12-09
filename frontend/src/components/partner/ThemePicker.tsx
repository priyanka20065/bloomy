import { cn } from '../../lib/cn'
import { THEMES, themeStyle } from '../../lib/partnerMedia'

interface Props {
  value: string
  onChange: (id: string) => void
  disabled?: boolean
}

/** Eight background choices drawn with gradients and small inline patterns. Only the chooser sees the result. */
export function ThemePicker({ value, onChange, disabled }: Props) {
  return (
    <div role="radiogroup" aria-label="Background" className="flex flex-wrap gap-2">
      {THEMES.map((t) => {
        const selected = t.id === value
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(t.id)}
            className={cn(
              'flex min-h-11 min-w-11 items-center gap-2 rounded-full border-2 bg-surface-container-lowest py-1 pl-1 pr-3 font-label-md text-label-md text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
              selected ? 'border-primary' : 'border-hairline',
            )}
          >
            <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded-full border border-hairline" style={themeStyle(t)} />
            {t.label}
          </button>
        )
      })}
    </div>
  )
}
