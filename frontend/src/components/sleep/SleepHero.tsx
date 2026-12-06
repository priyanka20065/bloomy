import { BunnyCharacter } from '../bunny/BunnyCharacter'
import { itemId, resolveLook } from '../../lib/bunny/catalog'
import { useOptionalProfile } from '../../lib/auth'
import { parseISO } from '../../lib/dates'
import { durationLabel, type SleepEntry } from '../../lib/sleep'
import { Skeleton } from '../ui/States'

export const dayLabel = (iso: string): string => parseISO(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/** Midnight card: the sleeping bunny and the latest night against the goal. */
export function SleepHero({ latest, today, goalMin, loading }: { latest: SleepEntry | null; today: string; goalMin: number; loading: boolean }) {
  const profile = useOptionalProfile()
  const moon = (profile.bunnyUnlocked ?? []).includes(itemId('background', 'moonlight'))
  const look = { ...resolveLook(profile), background: moon ? 'moonlight' : 'night sky' }
  return (
    <section aria-label="Last night" className="flex items-center gap-space-md rounded-3xl bg-midnight p-5 text-on-midnight shadow-glow-lg">
      <div className="w-24 shrink-0 sm:w-32">
        <BunnyCharacter state="sleepy" look={look} frame="circle" />
      </div>
      <div className="min-w-0">
        <p className="font-label-sm text-label-sm uppercase tracking-widest text-midnight-accent">{latest && latest.date !== today ? `Latest night · ${dayLabel(latest.date)}` : 'Last night'}</p>
        {loading ? (
          <Skeleton className="mt-2 block h-7 w-40 !bg-midnight-container" />
        ) : latest ? (
          <>
            <p className="mt-1 font-headline-md text-headline-md">
              {durationLabel(latest.durationMin)} <span className="text-on-midnight-variant">· goal {durationLabel(goalMin)}</span>
            </p>
            <p className="mt-1 font-body-md text-body-md text-on-midnight-variant">{latest.durationMin >= goalMin ? 'You reached your goal. Rest well.' : 'A little under your goal. Be gentle with yourself today.'}</p>
          </>
        ) : (
          <>
            <p className="mt-1 font-headline-md text-headline-md">Sweet dreams</p>
            <p className="mt-1 font-body-md text-body-md text-on-midnight-variant">Log how you slept when you wake up. Goal {durationLabel(goalMin)}.</p>
          </>
        )}
      </div>
    </section>
  )
}
