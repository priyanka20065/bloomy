import { NavLink } from 'react-router-dom'
import bunny from '../../assets/bunny.webp'
import { Icon } from '../ui/Icon'
import { NAV_ITEMS } from '../../lib/nav'
import { cn } from '../../lib/cn'

export function SideNav() {
  return (
    <aside className="fixed inset-y-0 left-0 z-50 hidden w-64 flex-col gap-space-lg border-r border-hairline bg-surface-container-lowest/80 p-space-lg backdrop-blur-xl lg:flex">
      <div className="flex items-center gap-3 px-2 pt-2">
        <img src={bunny} alt="" className="h-10 w-10 rounded-xl object-cover" />
        <div>
          <span className="block font-headline-md text-headline-md leading-6 text-on-surface">Bloomly</span>
          <span className="font-label-sm text-label-sm uppercase tracking-widest text-secondary">Sanctuary</span>
        </div>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-space-sm">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex h-12 items-center gap-3 rounded-full px-4 font-label-lg text-label-lg transition-all',
                isActive
                  ? 'bg-primary-container font-semibold text-on-primary-container shadow-[0_4px_16px_rgba(239,185,207,0.4)]'
                  : 'text-on-surface-variant hover:bg-surface-container-high',
              )
            }
          >
            <Icon name={item.icon} className="text-[22px]" />
            {item.label}
          </NavLink>
        ))}
      </nav>
      <p className="mt-auto px-2 font-body-sm text-body-sm text-on-surface-variant">Your body. Your journey. Your little companion.</p>
    </aside>
  )
}
