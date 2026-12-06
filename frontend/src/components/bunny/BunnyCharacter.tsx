/**
 * BunnyCharacter: the living bunny wrapper around BunnyFigure (design section 7).
 *
 * - State comes from the Reaction_Bus unless `state` is passed (6.7); look and name come from the
 *   profile unless passed, and the profile is read without requiring AuthProvider.
 * - The root `.bn-root` carries `data-state`, `data-motion`, `data-paused` and `data-loco` plus the
 *   idle timing variables that bunny.css reads (3.1-3.3, 3.10, 4.1-4.4).
 * - `interactive` wraps the figure in a native button with tap reactions (7.6, 7.7, 11.6, 11.7).
 * - Locomotion (3.5-3.7) is started from JavaScript only by setting `data-loco`; CSS plays it once.
 */
import './bunny.css'
import { useEffect, useId, useMemo, useRef, useState, type AnimationEvent, type CSSProperties } from 'react'
import { useOptionalProfile } from '../../lib/auth'
import { resolveLook, type BunnyLook } from '../../lib/bunny/catalog'
import { pickLine } from '../../lib/bunny/lines'
import {
  MOTION,
  blinkPeriodMs,
  createTapGate,
  pickTapState,
  useDocumentVisible,
  useReducedMotion,
  type TapGate,
} from '../../lib/bunny/motion'
import { useBunnyBus, useBunnySnapshot } from '../../lib/bunny/reactionBus'
import { accessibleName, type BunnyState } from '../../lib/bunny/states'
import { cn } from '../../lib/cn'
import { DEFAULT_BUNNY_NAME } from '../../lib/profile'
import { SpeechBubble } from '../ui/SpeechBubble'
import { BunnyFigure, type BunnyLoco } from './BunnyFigure'

export interface BunnyLocomotionRequest {
  kind: BunnyLoco
  /** Change the nonce to play the locomotion again. */
  nonce: number
}

export interface BunnyCharacterProps {
  /** Wrapper width; default '100%' (the container decides). Never narrower than 64 px. */
  size?: number | string
  /** Explicit state (onboarding preview); otherwise the Reaction_Bus state. */
  state?: BunnyState
  /** Explicit look (customization preview, onboarding); otherwise resolveLook(profile). */
  look?: BunnyLook
  /** Bunny name; default profile.bunnyName, then "Bloom". */
  name?: string
  /** Wrap the figure in a button with tap reactions. */
  interactive?: boolean
  /** Where the reaction line shows: in a bubble here, in the host page, or nowhere. */
  line?: 'bubble' | 'host' | 'none'
  /** Wrapper clip. */
  frame?: 'rounded' | 'circle' | 'none'
  /** Home hero: walk in once per browser session. */
  entrance?: 'walk-once-per-session'
  /** Gallery requests; a new nonce plays the locomotion once. */
  locomotion?: BunnyLocomotionRequest | null
  className?: string
}

/** sessionStorage flag for the once-per-session walk-in (3.7). */
export const WALKED_IN_KEY = 'bloomly.bunnyWalkedIn'
/** Tap gate window, measured from the previous accepted activation (7.7). */
export const TAP_WINDOW_MS = 600
/** Duration of a tap reaction (7.6). */
export const TAP_REACTION_MS = 1500
/** Extra time before the fallback timer clears a locomotion whose animationend never fired. */
export const LOCO_SLACK_MS = 100

const MIN_SIZE_PX = 64
const LOCO_MS: Record<BunnyLoco, number> = { walk: MOTION.walkMs, jump: MOTION.jumpMs }
const JUMP_STATES: ReadonlySet<BunnyState> = new Set<BunnyState>(['excited', 'celebrating'])

const FRAME_CLASS: Record<NonNullable<BunnyCharacterProps['frame']>, string> = {
  rounded: 'rounded-3xl overflow-hidden',
  circle: 'rounded-full overflow-hidden',
  none: '',
}

type BunnyVars = CSSProperties & Record<'--bn-breathe' | '--bn-blink' | '--bn-ear', string>

/** Reads and sets the walk-in flag. Storage errors count as "already walked" so nothing repeats. */
function claimWalkIn(): boolean {
  try {
    if (sessionStorage.getItem(WALKED_IN_KEY) !== null) return false
    sessionStorage.setItem(WALKED_IN_KEY, '1')
    return true
  } catch {
    return false
  }
}

export function BunnyCharacter({
  size = '100%',
  state,
  look,
  name,
  interactive = false,
  line = 'bubble',
  frame = 'rounded',
  entrance,
  locomotion = null,
  className,
}: BunnyCharacterProps) {
  const bus = useBunnyBus()
  const snapshot = useBunnySnapshot()
  const profile = useOptionalProfile()
  const reduced = useReducedMotion()
  const visible = useDocumentVisible()
  const hintId = useId()

  const shown: BunnyState = state ?? snapshot.state
  const shownLook = useMemo(() => look ?? resolveLook(profile), [look, profile])
  const shownName = name?.trim() || profile.bunnyName?.trim() || DEFAULT_BUNNY_NAME

  // Chosen once per instance so several bunnies on a page do not blink in sync.
  const [blinkMs] = useState(() => blinkPeriodMs(Math.random))
  const [loco, setLoco] = useState<BunnyLoco | null>(null)
  // Reduced_Motion never shows locomotion, even if a request slipped in before the setting changed (4.2, 4.4).
  const activeLoco = reduced ? null : loco

  // Jump once when the shown state becomes excited or celebrating (3.6). The key includes the reaction id,
  // so a new excited reaction after another one jumps again. The ref starts at the mount key, so mounting
  // (and StrictMode's repeated effect) does not count as a change.
  const jumpKey = `${state === undefined ? snapshot.reactionId : 0}:${shown}`
  const lastJumpKey = useRef(jumpKey)
  useEffect(() => {
    if (lastJumpKey.current === jumpKey) return
    lastJumpKey.current = jumpKey
    if (!reduced && JUMP_STATES.has(shown)) setLoco('jump')
  }, [jumpKey, shown, reduced])

  // Walk in once per browser session (3.7). The ref keeps StrictMode's second effect run harmless.
  const walkChecked = useRef(false)
  useEffect(() => {
    if (entrance !== 'walk-once-per-session' || walkChecked.current) return
    walkChecked.current = true
    if (claimWalkIn() && !reduced) setLoco('walk')
  }, [entrance, reduced])

  // Gallery locomotion: each new nonce plays once (10.3).
  const locoKind = locomotion?.kind
  const locoNonce = locomotion?.nonce
  const lastNonce = useRef<number | null>(null)
  useEffect(() => {
    if (locoKind === undefined || locoNonce === undefined || lastNonce.current === locoNonce) return
    lastNonce.current = locoNonce
    if (!reduced) setLoco(locoKind)
  }, [locoKind, locoNonce, reduced])

  // Fallback: jsdom and hidden tabs may never fire animationend.
  useEffect(() => {
    if (!loco) return
    const t = setTimeout(() => setLoco(null), LOCO_MS[loco] + LOCO_SLACK_MS)
    return () => clearTimeout(t)
  }, [loco])

  const onAnimationEnd = (e: AnimationEvent<HTMLDivElement>) => {
    const t = e.target
    if (t instanceof Element && t.classList.contains('bn-loco')) setLoco(null)
  }

  const gate = useRef<TapGate | null>(null)
  const onTap = () => {
    gate.current ??= createTapGate(TAP_WINDOW_MS)
    if (!gate.current.accept(performance.now())) return
    const picked = pickTapState(Math.random)
    bus.react(picked, { durationMs: TAP_REACTION_MS, line: pickLine(picked) })
  }

  const vars: BunnyVars = {
    width: size,
    minWidth: MIN_SIZE_PX,
    '--bn-breathe': `${MOTION.breatheMs}ms`,
    '--bn-blink': `${blinkMs}ms`,
    '--bn-ear': `${MOTION.earCycleMs}ms`,
  }

  const figure = <BunnyFigure state={shown} look={shownLook} label={accessibleName(shownName, shown)} loco={activeLoco} />
  const frameClass = cn('relative block aspect-square w-full', FRAME_CLASS[frame])
  const bubbleLine = line === 'bubble' ? snapshot.line : null

  return (
    <div
      className={cn('bn-root relative inline-block align-top', className)}
      style={vars}
      data-state={shown}
      data-motion={reduced ? 'reduced' : 'full'}
      data-paused={visible ? undefined : 'true'}
      data-loco={activeLoco ?? undefined}
      onAnimationEnd={onAnimationEnd}
    >
      {interactive ? (
        <>
          <button
            type="button"
            aria-describedby={hintId}
            onClick={onTap}
            className={cn(
              frameClass,
              'cursor-pointer p-0 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-container',
            )}
            style={{ minWidth: MIN_SIZE_PX, minHeight: MIN_SIZE_PX }}
          >
            {figure}
          </button>
          <span id={hintId} className="sr-only">
            Tap to play with {shownName}
          </span>
        </>
      ) : (
        <div className={frameClass}>{figure}</div>
      )}
      {bubbleLine && (
        <div
          aria-hidden="true"
          data-testid="bunny-bubble"
          className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-max max-w-[16rem] -translate-x-1/2"
        >
          <SpeechBubble>{bubbleLine}</SpeechBubble>
        </div>
      )}
    </div>
  )
}
