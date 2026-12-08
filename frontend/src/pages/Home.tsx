import {
  CycleCard,
  HeroCard,
  HydrationCard,
  LifestyleCard,
  MindfulChecklist,
  NutritionCard,
  QuickActions,
} from '../components/home/HomeSections'
import { YourDay } from '../components/home/DayCards'
import { MedicinesCard } from '../components/home/MedicinesCard'
import { TodayAtAGlance } from '../components/home/WellbeingCards'
import { SectionHeader } from '../components/ui/SectionHeader'
import { Tile, TileGrid } from '../components/ui/Tile'
import { useAuth } from '../lib/auth'
import { useCycle } from '../lib/hooks/useCycle'
import { useCycleFeatures } from '../lib/hooks/useCycleFeatures'
import { useWater } from '../lib/hooks/useWater'
import { NAV_ITEMS } from '../lib/nav'
import type { Accent } from '../components/ui/accents'

const EXPLORE: Record<string, { subtitle: string; accent: Accent }> = {
  '/health': { subtitle: 'Cycle, sleep, care', accent: 'rose' },
  '/nutrition': { subtitle: 'Meals & water', accent: 'peach' },
  '/life': { subtitle: 'Notes, tasks, habits', accent: 'sage' },
  '/buddy': { subtitle: 'Chat with Bunny', accent: 'lavender' },
}

export function Home() {
  const { user } = useAuth()
  const first = user?.name.split(' ')[0] ?? 'there'
  const { info, hasData } = useCycle()
  const cycleOn = useCycleFeatures()
  const water = useWater()
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        <HeroCard firstName={first} cycle={cycleOn && hasData ? info : null} water={water} />
        {cycleOn && <CycleCard cycle={hasData ? info : null} />}
        <div className="lg:col-span-2">
          <TodayAtAGlance />
        </div>
        <div className="lg:col-span-2">
          <YourDay />
        </div>
        <div className="grid grid-cols-2 gap-space-md">
          <HydrationCard water={water} />
          <LifestyleCard />
        </div>
        <NutritionCard />
        <MedicinesCard />
        <MindfulChecklist waterTotal={water.total} />
        <div className="lg:col-span-2">
          <QuickActions />
        </div>
      </div>
      <section aria-label="Explore">
        <SectionHeader icon="explore" eyebrow="Your sanctuary" title="Explore" />
        <TileGrid>
          {NAV_ITEMS.filter((n) => n.to !== '/').map((n) => (
            <Tile key={n.to} to={n.to} icon={n.icon} title={n.label} subtitle={EXPLORE[n.to].subtitle} accent={EXPLORE[n.to].accent} />
          ))}
        </TileGrid>
      </section>
    </>
  )
}
