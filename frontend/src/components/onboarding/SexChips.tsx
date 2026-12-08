import { Chip } from '../ui/Chip'
import { SEX_OPTIONS, type Sex } from '../../lib/sex'

interface Props {
  value: Sex | ''
  /** Called with the chosen value, or '' when the selected chip is pressed again (optional answer). */
  onChange: (next: Sex | '') => void
  disabled?: boolean
  className?: string
}

/** Optional single-choice Sex chips (radiogroup). Pressing the selected chip clears the answer. */
export function SexChips({ value, onChange, disabled, className }: Props) {
  return (
    <div>
      <span id="sex-label" className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Sex (optional)</span>
      <div role="radiogroup" aria-labelledby="sex-label" className="flex flex-wrap gap-2">
        {SEX_OPTIONS.map((o) => (
          <Chip
            key={o.value}
            role="radio"
            aria-checked={value === o.value}
            aria-pressed={undefined}
            accent="rose"
            selected={value === o.value}
            disabled={disabled}
            className={className ?? 'min-h-11'}
            onClick={() => onChange(value === o.value ? '' : o.value)}
          >
            {o.label}
          </Chip>
        ))}
      </div>
    </div>
  )
}
