import { NavLink } from 'react-router-dom'
import { Icon } from './Icon'
import { NAV_ITEMS } from '../../lib/nav'
import { cn } from '../../lib/cn'

const ACTIVE = 'bg-primary-container text-on-primary-container font-semibold shadow-[0_4px_16px_rgba(239,185,207,0.4)]'

export function BottomNav({ className }: { className?: string }) {
  return (
    <div className={cn('pointer-events-none fixed bottom-0 z-50 mb-3 w-full px-margin pb-safe', className)}>
      <nav
        aria-label="Main"
        className="pointer-events-auto mx-auto flex max-w-md items-center justify-between rounded-full border border-hairline/80 bg-surface-container-lowest/90 p-1.5 shadow-float backdrop-blur-xl"
      >
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex h-12 flex-1 flex-col items-center justify-center rounded-full transition-all',
                isActive ? ACTIVE : 'text-on-surface-variant',
              )
            }
          >
            <Icon name={item.icon} className="text-[20px]" />
            <span className="mt-0.5 font-label-sm text-label-sm">{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
