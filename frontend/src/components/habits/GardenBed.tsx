import type { GrowthStage, PlantKind } from '../../lib/habits'
import { Plant, plantLabel } from './Plant'

export interface GardenPlant {
  id: string
  name: string
  kind: PlantKind
  stage: GrowthStage
  thirsty: boolean
  doneToday: boolean
  dueToday: boolean
}

const todayText = (p: GardenPlant): string => (p.doneToday ? 'Watered today' : p.dueToday ? 'Not watered yet today' : 'Resting today')
const fullLabel = (p: GardenPlant): string => `${p.name}: ${plantLabel(p.kind, p.stage, p.thirsty)}. ${todayText(p)}`

function Badge() {
  return (
    <span aria-hidden="true" className="absolute right-1 top-0 flex h-6 w-6 items-center justify-center rounded-full bg-white/90 shadow-sm">
      <svg viewBox="0 0 24 24" width={16} height={16}>
        <path d="M12 3 C12 3 5.5 10.5 5.5 15 a6.5 6.5 0 0 0 13 0 C18.5 10.5 12 3 12 3 Z" fill="#8ec9ea" />
        <ellipse cx={9.6} cy={14.5} rx={1.4} ry={2.4} fill="#fff" opacity={0.6} />
      </svg>
    </span>
  )
}

function Item({ p, onSelect, selected }: { p: GardenPlant; onSelect?: (id: string) => void; selected: boolean }) {
  const inner = (
    <>
      <span className="relative block">
        <Plant kind={p.kind} stage={p.stage} thirsty={p.thirsty} size={88} title={plantLabel(p.kind, p.stage, p.thirsty)} />
        {p.doneToday && <Badge />}
      </span>
      <span aria-hidden="true" className="mt-1 block w-full truncate text-center text-xs font-semibold text-on-surface">
        {p.name}
      </span>
    </>
  )
  const cls = `flex min-w-0 flex-col items-center rounded-2xl p-1 ${p.dueToday || p.doneToday ? '' : 'opacity-70'}`
  if (onSelect) {
    return (
      <li className="min-w-0">
        <button
          type="button"
          aria-label={fullLabel(p)}
          aria-pressed={selected}
          onClick={() => onSelect(p.id)}
          className={`${cls} w-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${selected ? 'bg-white/70 ring-2 ring-primary' : 'hover:bg-white/40'}`}
        >
          {inner}
        </button>
      </li>
    )
  }
  return (
    <li className="min-w-0">
      <figure role="img" aria-label={fullLabel(p)} className={`${cls} m-0`}>
        {inner}
      </figure>
    </li>
  )
}

export function GardenBed({
  plants,
  onSelect,
  selectedId,
  className = '',
}: {
  plants: readonly GardenPlant[]
  onSelect?: (id: string) => void
  selectedId?: string | null
  className?: string
}) {
  return (
    <section
      className={`relative w-full max-w-full overflow-hidden rounded-3xl bg-gradient-to-b from-[#ffd9c2] via-[#ffe8d6] to-[#fff4e6] shadow-sm ${className}`}
    >
      <svg aria-hidden="true" viewBox="0 0 40 40" className="pointer-events-none absolute right-4 top-3 h-14 w-14">
        <circle cx={20} cy={20} r={12} fill="#ffe08a" opacity={0.45} />
        <circle cx={20} cy={20} r={8} fill="#ffd45c" />
        <circle cx={17} cy={17} r={3} fill="#fff1b8" opacity={0.7} />
      </svg>
      <div className="relative px-3 pb-8 pt-8 sm:px-5">
        {plants.length === 0 ? (
          <div className="flex flex-col items-center py-4 text-center">
            <Plant kind="sunflower" stage={0} size={96} />
            <p className="mt-2 text-sm font-medium text-on-surface-variant">Your garden is ready for its first seed.</p>
          </div>
        ) : (
          <ul className="m-0 grid list-none grid-cols-3 gap-x-1 gap-y-3 p-0 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {plants.map((p) => (
              <Item key={p.id} p={p} onSelect={onSelect} selected={selectedId === p.id} />
            ))}
          </ul>
        )}
      </div>
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-6 rounded-t-[50%] bg-gradient-to-b from-[#b5dba9] to-[#8a5a3c]/80" />
    </section>
  )
}
