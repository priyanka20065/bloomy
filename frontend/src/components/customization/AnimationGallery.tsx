/**
 * AnimationGallery: previews every Bunny_State and both Locomotions on the Customization_Screen (10.1-10.5).
 *
 * - State buttons go through the Reaction_Bus, so the preview shows the state with a line and returns to
 *   Ambient_State when the 4000 ms reaction expires (10.2, 10.5).
 * - Walk and Jump hand a fresh request to the preview through `onLocomotion` (10.3). Under Reduced_Motion
 *   BunnyCharacter ignores locomotion, so the buttons stay operable and play nothing (10.4).
 */
import { useId, useRef, useState } from 'react'
import { useOptionalProfile } from '../../lib/auth'
import { pickLine } from '../../lib/bunny/lines'
import { useReducedMotion } from '../../lib/bunny/motion'
import { useBunnyBus, useBunnySnapshot } from '../../lib/bunny/reactionBus'
import { BUNNY_STATES, STATE_LABEL, type BunnyState } from '../../lib/bunny/states'
import { DEFAULT_BUNNY_NAME } from '../../lib/profile'
import type { BunnyLocomotionRequest } from '../bunny/BunnyCharacter'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'

/** How long a gallery preview plays before the bunny returns to Ambient_State (10.5). */
export const GALLERY_REACTION_MS = 4000

const LOCOMOTIONS: ReadonlyArray<{ kind: BunnyLocomotionRequest['kind']; label: string }> = [
  { kind: 'walk', label: 'Walk' },
  { kind: 'jump', label: 'Jump' },
]

const CHIP_CLASS = 'focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-container'

interface Props {
  onLocomotion: (request: BunnyLocomotionRequest) => void
}

export function AnimationGallery({ onLocomotion }: Props) {
  const bus = useBunnyBus()
  const snapshot = useBunnySnapshot()
  const reduced = useReducedMotion()
  const profile = useOptionalProfile()
  const headingId = useId()
  const name = profile.bunnyName?.trim() || DEFAULT_BUNNY_NAME

  const [active, setActive] = useState<{ state: BunnyState; id: number } | null>(null)
  const nonce = useRef(0)

  const play = (state: BunnyState) => {
    const id = bus.react(state, { durationMs: GALLERY_REACTION_MS, line: pickLine(state) })
    setActive(id ? { state, id } : null)
  }

  const isPlaying = (state: BunnyState) =>
    active !== null && active.state === state && snapshot.reactionId === active.id

  return (
    <Card as="section" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 font-headline-sm text-headline-sm text-on-surface">
        Animation gallery
      </h2>
      {reduced && (
        <p className="mb-3 font-body-md text-body-md text-on-surface-variant">
          Motion is reduced by your device setting, so {name} shows a still pose.
        </p>
      )}
      <div role="group" aria-labelledby={headingId} className="flex flex-wrap gap-2">
        {BUNNY_STATES.map((state) => (
          <Chip key={state} accent="rose" selected={isPlaying(state)} onClick={() => play(state)} className={CHIP_CLASS}>
            {STATE_LABEL[state]}
          </Chip>
        ))}
        {LOCOMOTIONS.map(({ kind, label }) => (
          <Chip
            key={kind}
            accent="lavender"
            icon={kind === 'walk' ? 'directions_walk' : 'arrow_upward'}
            aria-pressed={undefined}
            onClick={() => onLocomotion({ kind, nonce: ++nonce.current })}
            className={CHIP_CLASS}
          >
            {label}
          </Chip>
        ))}
      </div>
    </Card>
  )
}
