import type { ButtonHTMLAttributes } from 'react'
import { Icon } from './Icon'
import { cn } from '../../lib/cn'

export type PillVariant = 'primary' | 'secondary' | 'ghost' | 'dark' | 'micro' | 'compact' | 'compactWhite' | 'compactPlum'

const VARIANTS: Record<PillVariant, string> = {
  primary:
    'bg-primary-container text-on-primary-container px-space-xl py-space-md shadow-glow-sm border border-white/60 hover:bg-primary-fixed-dim',
  secondary: 'bg-blush text-on-surface px-space-lg py-space-sm hover:bg-primary-fixed',
  ghost: 'border-[1.5px] border-primary-container text-secondary px-space-lg py-space-sm hover:bg-blush',
  dark: 'bg-primary text-on-primary px-space-lg py-space-sm shadow-sm hover:opacity-90',
  micro: 'h-9 bg-blush text-on-surface px-3.5 shadow-sm hover:bg-primary-fixed',
  compact: 'h-9 bg-primary-container text-on-primary-container px-3.5 shadow-glow-sm hover:opacity-95',
  compactWhite: 'h-9 bg-surface-container-lowest text-on-surface-variant px-3.5 shadow-sm hover:bg-surface-container-high',
  compactPlum: 'h-9 bg-secondary-fixed text-on-secondary-fixed px-3.5 shadow-sm hover:opacity-90',
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PillVariant
  icon?: string
  fullWidth?: boolean
}

export function PillButton({ variant = 'primary', icon, fullWidth, className, children, type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-full font-label-lg text-label-lg transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none motion-reduce:active:scale-100',
        VARIANTS[variant],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {icon && <Icon name={icon} className="text-[17px]" />}
      {children}
    </button>
  )
}
