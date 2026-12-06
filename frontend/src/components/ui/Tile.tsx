import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { ACCENT_CLASSES, type Accent } from './accents'
import { cn } from '../../lib/cn'

interface TileProps {
  to: string
  icon: string
  title: string
  subtitle?: string
  badge?: string
  accent?: Accent
}

export function Tile({ to, icon, title, subtitle, badge, accent = 'rose' }: TileProps) {
  return (
    <Link
      to={to}
      className="group relative flex flex-col gap-3 rounded-3xl border border-hairline bg-surface-container-lowest p-4 shadow-glow transition-transform active:scale-95"
    >
      <div className="flex items-start justify-between">
        <div className={cn('flex h-11 w-11 items-center justify-center rounded-2xl', ACCENT_CLASSES[accent])}>
          <Icon name={icon} className="text-[24px]" />
        </div>
        {badge && (
          <span className="rounded-full bg-blush px-2 py-0.5 font-label-sm text-label-sm uppercase text-on-primary-container">
            {badge}
          </span>
        )}
      </div>
      <div>
        <h3 className="font-title-md text-title-md text-on-surface">{title}</h3>
        {subtitle && <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">{subtitle}</p>}
      </div>
    </Link>
  )
}

export function TileGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-2 gap-space-md md:grid-cols-3 lg:grid-cols-4', className)}>{children}</div>
}
