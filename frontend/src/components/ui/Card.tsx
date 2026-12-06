import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type CardVariant = 'default' | 'soft' | 'tinted'

const VARIANTS: Record<CardVariant, string> = {
  default: 'bg-surface-container-lowest shadow-glow',
  soft: 'bg-surface-container-low shadow-glow-lg',
  tinted: 'bg-gradient-to-br from-cream to-blush shadow-glow-lg',
}

interface CardProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant
  as?: 'section' | 'div' | 'article'
}

export function Card({ variant = 'default', as: Tag = 'section', className, ...rest }: CardProps) {
  return <Tag className={cn('relative rounded-3xl p-5', VARIANTS[variant], className)} {...rest} />
}
