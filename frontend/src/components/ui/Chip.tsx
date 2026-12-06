import type { ButtonHTMLAttributes } from 'react'
import { cn } from '../../lib/cn'
import { Icon } from './Icon'
import { ACCENT_CLASSES, type Accent } from './accents'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean
  accent?: Accent
  icon?: string
}

export function Chip({ selected = false, accent = 'sage', icon, className, type = 'button', children, ...rest }: Props) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={cn(
        'h-8 rounded-full px-3.5 font-label-md text-label-md transition-colors',
        selected
          ? cn(ACCENT_CLASSES[accent], 'font-bold text-on-surface')
          : 'border border-hairline bg-surface-container-lowest text-on-surface-variant',
        icon && 'inline-flex items-center gap-1.5',
        className,
      )}
      {...rest}
    >
      {icon && <Icon name={icon} className="text-[16px]" />}
      {children}
    </button>
  )
}
