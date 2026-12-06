import { BunnyCharacter } from '../bunny/BunnyCharacter'
import { resolveLook } from '../../lib/bunny/catalog'
import { cn } from '../../lib/cn'

const BACKGROUND: Record<string, string> = {
  garden: 'bg-sage',
  clouds: 'bg-mist',
  'night sky': 'bg-gradient-to-b from-inverse-surface to-secondary',
  blossom: 'bg-blush',
}

/**
 * Onboarding step 9 and summary preview: the SVG bunny in the chosen look (1.6, 8.3).
 * State and look are passed explicitly and nothing here fetches (14.1). The bunny fills the box
 * (its default width is 100%). Unknown or locked values fall back to the category defaults (resolveLook).
 */
export function BunnyPreview({ outfit = 'none', accessory = 'none', background = 'garden', className }: { outfit?: string; accessory?: string; background?: string; className?: string }) {
  return (
    <div
      data-testid="bunny-preview"
      className={cn('relative mx-auto flex h-52 w-52 items-center justify-center overflow-hidden rounded-3xl', BACKGROUND[background] ?? BACKGROUND.garden, className)}
    >
      <BunnyCharacter
        state="happy"
        look={resolveLook({ bunnyOutfit: outfit, bunnyAccessory: accessory, bunnyBackground: background })}
        line="none"
        frame="none"
      />
    </div>
  )
}
