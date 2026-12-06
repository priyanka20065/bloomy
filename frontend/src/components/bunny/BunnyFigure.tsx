/**
 * The layered SVG bunny (design section 5; Requirements 1.1, 1.2, 1.4, 1.5, 1.8, 1.9, 2.2, 3.9).
 *
 * Original vector art authored for Bloomly in a fixed 0 0 240 240 viewBox. Every anatomy part is a
 * `<g data-part="…">` so it can be transformed on its own. Anatomy fills and strokes come only from
 * BUNNY_PALETTE; item layers come from items.tsx and state props from props.tsx.
 *
 * Motion contract with bunny.css:
 * - pose changes set only inline `transform` on `.bn-pose` groups (ears, paws, pose eyelid);
 * - variant groups (`.bn-variant`: eyes, mouths, props) are always in the DOM and switch by `opacity`;
 * - idle motion runs on separate inner groups (`.bn-breathe`, `.bn-idle`, `.bn-blink`) so it never
 *   fights a pose transform; locomotion runs on `.bn-loco` while `data-loco` is set.
 * Nothing here animates from JavaScript.
 */
import { useId, type CSSProperties } from 'react'
import { CATEGORIES, itemId, type BunnyLook, type ItemId } from '../../lib/bunny/catalog'
import type { BunnyState } from '../../lib/bunny/states'
import { itemLayer, toIdPrefix, type ItemLayerDef, type ItemLayerGroup } from './items'
import { BUNNY_PALETTE as P } from './palette'
import { EAR_TRANSFORMS, EYE_POSES, MOUTH_POSES, PAW_TRANSFORMS, POSES, lidTransform, type EarPose, type EyePose, type MouthPose } from './poses'
import { StatePropLayer } from './props'

export type BunnyLoco = 'walk' | 'jump'

export interface BunnyFigureProps {
  state: BunnyState
  look: BunnyLook
  /** Accessible name of the `role="img"` svg. */
  label: string
  /** Locomotion currently playing; sets `data-loco` on the `.bn-loco` group. */
  loco?: BunnyLoco | null
  className?: string
}

/** Every anatomy `data-part` the figure renders (Requirement 1.1). */
export const BUNNY_PARTS = [
  'shadow',
  'ear-left',
  'ear-right',
  'body',
  'foot-left',
  'foot-right',
  'head',
  'cheeks',
  'eyes',
  'eyelids',
  'nose',
  'mouth',
  'paws',
  'paw-left',
  'paw-right',
] as const

/** Eye centres; glasses (items.tsx) and the tear prop (props.tsx) are drawn against these. */
const EYE_L = { x: 96, y: 112 }
const EYE_R = { x: 144, y: 112 }
const EYES = [EYE_L, EYE_R] as const

const OUTLINE = { stroke: P.outline, strokeWidth: 1.5, strokeLinejoin: 'round' as const }
const MOUTH_LINE = {
  stroke: P.mouth,
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  fill: 'none',
}

const shown = (on: boolean): CSSProperties => ({ opacity: on ? 1 : 0 })

// ---------------------------------------------------------------------------------------------------------------
// Ears. Base centre (pivot) at (cx, 86), tip near y 27. `dir` mirrors the right ear.

function earPaths(cx: number, dir: 1 | -1) {
  const x = (dx: number) => cx + dir * dx
  return {
    outer: `M${x(-8)} 86 C${x(-18)} 66 ${x(-20)} 40 ${x(-8)} 30 C${x(-2)} 25 ${x(6)} 26 ${x(10)} 32 C${x(18)} 46 ${x(15)} 68 ${x(8)} 86 Z`,
    inner: `M${x(-4)} 82 C${x(-12)} 64 ${x(-13)} 43 ${x(-5)} 36 C${x(-1)} 33 ${x(4)} 34 ${x(6)} 38 C${x(11)} 50 ${x(9)} 66 ${x(4)} 82 Z`,
    shine: `M${x(-2)} 72 C${x(-7)} 60 ${x(-8)} 48 ${x(-4)} 41`,
  }
}

function Ear({ side, pose, transform, fur }: { side: 'left' | 'right'; pose: EarPose; transform: string; fur: string }) {
  const left = side === 'left'
  const d = earPaths(left ? 98 : 146, left ? 1 : -1)
  return (
    <g data-part={`ear-${side}`} data-pose={pose} className="bn-pose" style={{ transform }}>
      <g className={`bn-idle ${left ? 'bn-ear-l' : 'bn-ear-r'}`}>
        <path d={d.outer} fill={fur} {...OUTLINE} />
        <path d={d.inner} fill={P.innerEar} />
        <path d={d.shine} fill="none" stroke={P.innerEarLight} strokeWidth={2.5} strokeLinecap="round" />
      </g>
    </g>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Eyes. Each variant draws both eyes.

function GlossyEye({ x, y, rx, ry, look = 0 }: { x: number; y: number; rx: number; ry: number; look?: number }) {
  return (
    <g>
      <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={P.eye} />
      <ellipse cx={x} cy={y + 3 + look} rx={rx * 0.62} ry={ry * 0.5} fill={P.eyeIris} />
      <circle cx={x + rx * 0.32} cy={y - ry * 0.38 + look} r={rx * 0.32} fill={P.eyeShine} />
      <circle cx={x - rx * 0.34} cy={y + ry * 0.36 + look} r={rx * 0.14} fill={P.eyeShine} opacity={0.85} />
    </g>
  )
}

/** Four-point sparkle with concave sides. */
const sparkle = (x: number, y: number, r: number) =>
  `M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r} Z`

function EyeVariant({ kind }: { kind: EyePose }) {
  switch (kind) {
    case 'round':
      return (
        <>
          {EYES.map((e) => (
            <GlossyEye key={e.x} x={e.x} y={e.y} rx={10} ry={11} />
          ))}
        </>
      )
    case 'arc':
      return (
        <>
          {EYES.map((e) => (
            <path key={e.x} d={`M${e.x - 9} ${e.y + 2} Q${e.x} ${e.y - 9} ${e.x + 9} ${e.y + 2}`} {...MOUTH_LINE} stroke={P.eye} strokeWidth={3.2} />
          ))}
        </>
      )
    case 'sparkle':
      return (
        <>
          {EYES.map((e) => (
            <g key={e.x}>
              <ellipse cx={e.x} cy={e.y} rx={11} ry={12} fill={P.eye} />
              <ellipse cx={e.x} cy={e.y + 3} rx={7} ry={6} fill={P.eyeIris} />
              <path d={sparkle(e.x + 3.5, e.y - 4, 5.5)} fill={P.eyeShine} />
              <circle cx={e.x - 4} cy={e.y + 5} r={1.8} fill={P.eyeShine} />
            </g>
          ))}
        </>
      )
    case 'soft':
      return (
        <>
          {EYES.map((e) => (
            <GlossyEye key={e.x} x={e.x} y={e.y + 1} rx={9} ry={8.5} look={0.5} />
          ))}
        </>
      )
    case 'lookUp':
      return (
        <>
          {EYES.map((e) => (
            <GlossyEye key={e.x} x={e.x} y={e.y} rx={10} ry={11} look={-5} />
          ))}
        </>
      )
  }
}

/** Lid covering both eyes (x cx-12..cx+12, y 99..124), with an outline on its lower edge. */
function Lids() {
  return (
    <>
      {EYES.map((e) => (
        <g key={e.x}>
          <path d={`M${e.x - 12.5} 99 H${e.x + 12.5} V120 Q${e.x} 127 ${e.x - 12.5} 120 Z`} fill={P.furBase} />
          <path d={`M${e.x - 12.5} 120 Q${e.x} 127 ${e.x + 12.5} 120`} fill="none" stroke={P.outline} strokeWidth={1.5} strokeLinecap="round" />
        </g>
      ))}
    </>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Mouths, centred under the nose at (120, 124).

const PHILTRUM = <path d="M120 128 V133" {...MOUTH_LINE} />

function MouthVariant({ kind }: { kind: MouthPose }) {
  switch (kind) {
    case 'smile':
      return (
        <>
          {PHILTRUM}
          <path d="M110 132 Q115 138 120 133 Q125 138 130 132" {...MOUTH_LINE} />
        </>
      )
    case 'grin':
      return (
        <>
          <path d="M108 132 Q120 132 132 132 Q130 146 120 146 Q110 146 108 132 Z" {...MOUTH_LINE} fill={P.mouth} />
          <ellipse cx={120} cy={142} rx={6} ry={3} fill={P.tongue} />
        </>
      )
    case 'open':
      return (
        <>
          <ellipse cx={120} cy={138} rx={7} ry={8} fill={P.mouth} />
          <ellipse cx={120} cy={142} rx={4.5} ry={3.2} fill={P.tongue} />
        </>
      )
    case 'smallO':
      return <ellipse cx={120} cy={136} rx={3.4} ry={3.8} fill={P.mouth} />
    case 'frown':
      return (
        <>
          {PHILTRUM}
          <path d="M112 139 Q120 132 128 139" {...MOUTH_LINE} />
        </>
      )
    case 'flat':
      return (
        <>
          {PHILTRUM}
          <path d="M113 135 Q120 133.5 127 135" {...MOUTH_LINE} />
        </>
      )
    case 'talk':
      return (
        <>
          <path d="M112 133 Q120 131 128 133 Q126 143 120 143 Q114 143 112 133 Z" fill={P.mouth} />
          <ellipse cx={120} cy={140} rx={4} ry={2.4} fill={P.tongue} />
        </>
      )
    case 'chew':
      return (
        <>
          {PHILTRUM}
          <path d="M113 133 Q116.5 137.5 120 134 Q123.5 137.5 127 133" {...MOUTH_LINE} />
          <ellipse cx={120} cy={137} rx={2.6} ry={1.6} fill={P.tongue} />
        </>
      )
    case 'soft':
      return (
        <>
          {PHILTRUM}
          <path d="M114 134 Q120 139 126 134" {...MOUTH_LINE} />
        </>
      )
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Feet and paws.

function Foot({ side }: { side: 'left' | 'right' }) {
  const cx = side === 'left' ? 88 : 152
  const cy = 222
  return (
    <g data-part={`foot-${side}`} className="bn-foot">
      <ellipse cx={cx} cy={cy} rx={18} ry={9} fill={P.furCream} {...OUTLINE} />
      <ellipse cx={cx} cy={cy + 1.5} rx={7.5} ry={4.5} fill={P.pawPad} />
      {[-7, 0, 7].map((dx) => (
        <circle key={dx} cx={cx + dx} cy={cy - 5} r={2.2} fill={P.pawPad} />
      ))}
    </g>
  )
}

function Paw({ side, transform }: { side: 'left' | 'right'; transform: string }) {
  const cx = side === 'left' ? 94 : 146
  const cy = 176
  return (
    <g data-part={`paw-${side}`} className="bn-pose" style={{ transform }}>
      <ellipse cx={cx} cy={cy} rx={11} ry={14} fill={P.furCream} {...OUTLINE} />
      <path d={`M${cx - 4} ${cy + 10} Q${cx} ${cy + 13} ${cx + 4} ${cy + 10}`} fill="none" stroke={P.outline} strokeWidth={1.2} strokeLinecap="round" />
    </g>
  )
}

// ---------------------------------------------------------------------------------------------------------------

type GroupedItems = Record<ItemLayerGroup, Array<{ id: ItemId; def: ItemLayerDef }>>

/** Look items sorted into the BunnyFigure layer named by each item's `group` (`none` items draw nothing). */
export function groupLookItems(look: BunnyLook): GroupedItems {
  const out: GroupedItems = {
    background: [],
    outfit: [],
    'accessory-face': [],
    bow: [],
    hat: [],
    'accessory-body': [],
  }
  for (const c of CATEGORIES) {
    const id = itemId(c, look[c])
    const def = itemLayer(id)
    if (def) out[def.group].push({ id, def })
  }
  return out
}

export function BunnyFigure({ state, look, label, loco = null, className }: BunnyFigureProps) {
  const p = `bn${toIdPrefix(useId())}`
  const pose = POSES[state]
  const ears = EAR_TRANSFORMS[pose.ears]
  const paws = PAW_TRANSFORMS[pose.paws]
  const items = groupLookItems(look)
  const layer = (g: ItemLayerGroup) =>
    items[g].map(({ id, def: { Layer } }) => <Layer key={id} idPrefix={p} />)

  const furId = `${p}-fur`
  const bodyId = `${p}-body`
  const earId = `${p}-ear`

  return (
    <svg
      viewBox="0 0 240 240"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
      focusable="false"
      className={className}
      data-state={state}
    >
      <defs aria-hidden="true">
        <radialGradient id={furId} cx="45%" cy="38%" r="65%">
          <stop offset="0%" stopColor={P.furCream} />
          <stop offset="70%" stopColor={P.furCream} />
          <stop offset="100%" stopColor={P.furBase} />
        </radialGradient>
        <radialGradient id={bodyId} cx="50%" cy="35%" r="70%">
          <stop offset="0%" stopColor={P.furCream} />
          <stop offset="100%" stopColor={P.furBase} />
        </radialGradient>
        <linearGradient id={earId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={P.furCream} />
          <stop offset="100%" stopColor={P.furBase} />
        </linearGradient>
      </defs>

      <g data-layer="background" aria-hidden="true">
        {layer('background')}
      </g>

      <g className="bn-loco" data-loco={loco ?? undefined} aria-hidden="true">
        <ellipse data-part="shadow" cx={120} cy={222} rx={60} ry={8} fill={P.furShade} opacity={0.5} />

        <g className="bn-breathe">
          <Ear side="left" pose={pose.ears} transform={ears.left} fur={`url(#${earId})`} />
          <Ear side="right" pose={pose.ears} transform={ears.right} fur={`url(#${earId})`} />

          <g data-part="body">
            <ellipse cx={120} cy={184} rx={52} ry={44} fill={`url(#${bodyId})`} {...OUTLINE} />
            <ellipse cx={120} cy={194} rx={30} ry={27} fill={P.furPink} />
            <Foot side="left" />
            <Foot side="right" />
          </g>

          <g data-layer="outfit">{layer('outfit')}</g>

          <g data-part="head">
            <path d="M111 59 Q114 49 120 55 Q126 48 129 59 Z" fill={P.furCream} {...OUTLINE} />
            <ellipse cx={120} cy={112} rx={64} ry={56} fill={`url(#${furId})`} {...OUTLINE} />
            <ellipse cx={120} cy={154} rx={40} ry={9} fill={P.furShade} opacity={0.35} />
            <path d="M88 93 Q96 88 104 92" fill="none" stroke={P.brow} strokeWidth={2.5} strokeLinecap="round" />
            <path d="M136 92 Q144 88 152 93" fill="none" stroke={P.brow} strokeWidth={2.5} strokeLinecap="round" />

            <g data-part="cheeks" className="bn-pose" style={{ opacity: pose.cheek }}>
              <ellipse cx={80} cy={130} rx={12} ry={7} fill={P.cheek} />
              <ellipse cx={160} cy={130} rx={12} ry={7} fill={P.cheek} />
            </g>

            <g data-part="eyes" data-variant={pose.eyes}>
              {EYE_POSES.map((k) => (
                <g key={k} className="bn-variant" data-variant={k} data-active={k === pose.eyes ? 'true' : 'false'} style={shown(k === pose.eyes)}>
                  <EyeVariant kind={k} />
                </g>
              ))}
            </g>

            <g data-part="eyelids">
              <g className="bn-pose" data-lid="pose" style={{ transform: lidTransform(pose.lid) }}>
                <Lids />
              </g>
              <g className="bn-blink" data-lid="blink" style={{ transform: 'scaleY(0)' }}>
                <Lids />
              </g>
            </g>

            <g data-part="nose">
              <path d="M114 122 Q120 118.5 126 122 Q124.5 127.5 120 128.5 Q115.5 127.5 114 122 Z" fill={P.nose} stroke={P.outline} strokeWidth={1} strokeLinejoin="round" />
              <ellipse cx={118} cy={122.2} rx={1.8} ry={1} fill={P.eyeShine} opacity={0.7} />
            </g>

            <g data-part="mouth" data-variant={pose.mouth}>
              {MOUTH_POSES.map((k) => (
                <g key={k} className="bn-variant" data-variant={k} data-active={k === pose.mouth ? 'true' : 'false'} style={shown(k === pose.mouth)}>
                  <MouthVariant kind={k} />
                </g>
              ))}
            </g>

            <g data-layer="accessory-face">{layer('accessory-face')}</g>
            <g data-layer="bow">{layer('bow')}</g>
            <g data-layer="hat">{layer('hat')}</g>
          </g>

          <g data-layer="accessory-body">{layer('accessory-body')}</g>

          <g data-part="paws" data-pose={pose.paws}>
            <Paw side="left" transform={paws.left} />
            <Paw side="right" transform={paws.right} />
          </g>

          <g data-layer="prop">
            <StatePropLayer layer="prop" active={pose.prop} />
          </g>
        </g>

        <g data-layer="effects">
          <StatePropLayer layer="effects" active={pose.prop} />
        </g>
      </g>
    </svg>
  )
}
