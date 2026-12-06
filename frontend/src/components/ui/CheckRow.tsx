import { useId, type ReactNode } from 'react'
import { cn } from '../../lib/cn'

interface Props {
  checked: boolean
  onChange: (checked: boolean) => void
  title: string
  hint?: ReactNode
}

export function CheckRow({ checked, onChange, title, hint }: Props) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex cursor-pointer items-center gap-3 rounded-2xl p-3',
        checked ? 'bg-surface-container-low/60' : 'bg-surface-container-lowest shadow-sm',
      )}
    >
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 rounded-md accent-primary" />
      <div className="flex-1">
        <span className={cn('font-title-md text-title-md text-on-surface', checked && 'line-through opacity-70')}>{title}</span>
        {hint && <span className="block font-body-sm text-body-sm text-on-surface-variant">{hint}</span>}
      </div>
    </label>
  )
}
