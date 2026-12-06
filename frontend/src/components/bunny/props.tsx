import type { CSSProperties, ReactElement } from 'react'
import { BUNNY_PALETTE as P, ITEM_TOKENS as T } from './palette'
import { PROP_KINDS, type PropKind } from './poses'

/**
 * State props of the SVG bunny (Requirements 2.3, 2.4, 2.5, 2.7, 1.4).
 *
 * Every drawing here is original vector art authored for Bloomly, in the 0 0 240 240 bunny viewBox. Each prop
 * stays inside the safe area (x 16..224, y 20..232). All props are always in the DOM; the active one is shown with
 * `opacity` plus a scale pop (inline `opacity` / `transform` only, eased by the `.bn-variant` / `.bn-prop`
 * transitions in bunny.css). Nothing is animated from JavaScript: looping props only carry class names
 * (`bn-loop bn-twinkle`, `bn-loop bn-drift`, `bn-loop bn-float`) and a `--bn-i` stagger index for bunny.css.
 */

export type PropName = Exclude<PropKind, 'none'>

/** `prop`: in front of the paws, inside the breathing group. `effects`: the front-most effects layer. */
export type PropLayerName = 'prop' | 'effects'

/** Looping keyframe family that bunny.css applies to the prop's `.bn-loop` pieces (off under Reduced_Motion). */
export type PropLoop = 'twinkle' | 'drift' | 'float'

/** Axis-aligned box in viewBox units. */
export interface PropBounds {
  x: number
  y: number
  w: number
  h: number
}

export interface PropDef {
  layer: PropLayerName
  /** Approximate static bounding box of the drawing, strokes included. */
  bounds: PropBounds
  /** Scale-pop origin in viewBox units (`transform-box: view-box`). */
  origin: { x: number; y: number }
  loop?: PropLoop
  Art: () => ReactElement
}

/** Safe area for everything except the background (design section 5). */
export const PROP_SAFE_AREA: PropBounds = { x: 16, y: 20, w: 208, h: 212 }

/** Inline transforms for the scale pop. Hidden props are also fully transparent. */
export const PROP_SHOWN_TRANSFORM = 'scale(1)'
export const PROP_HIDDEN_TRANSFORM = 'scale(0.6)'

const OUTLINE = { stroke: P.outline, strokeWidth: 1.5, strokeLinejoin: 'round' as const }

const r1 = (n: number) => Math.round(n * 10) / 10

/** Bounds of circles `(cx, cy, radius)` around a set of points. */
function boundsOf(pts: ReadonlyArray<readonly [number, number, number]>): PropBounds {
  const x0 = Math.min(...pts.map(([x, , r]) => x - r))
  const y0 = Math.min(...pts.map(([, y, r]) => y - r))
  const x1 = Math.max(...pts.map(([x, , r]) => x + r))
  const y1 = Math.max(...pts.map(([, y, r]) => y + r))
  return { x: r1(x0), y: r1(y0), w: r1(x1 - x0), h: r1(y1 - y0) }
}

/** Index variable for staggered loop delays in bunny.css. */
const stagger = (i: number) => ({ ['--bn-i']: i }) as CSSProperties

// ---------------------------------------------------------------------------------------------------------------
// Held props, centred on (120, 172) between the paws.

function Cup() {
  return (
    <g>
      {/* straw, outlined, rising toward the mouth */}
      <path d="M127 154 L123 141" stroke={P.outline} strokeWidth={5} strokeLinecap="round" fill="none" />
      <path d="M127 154 L123 141" stroke={P.furCream} strokeWidth={3} strokeLinecap="round" fill="none" />
      <path
        d="M104 152 L136 152 L132.6 187 Q132.2 191 128 191 L112 191 Q107.8 191 107.4 187 Z"
        fill={T.primaryContainer}
        {...OUTLINE}
      />
      <path d="M106.6 178 L133.4 178" stroke={T.blush} strokeWidth={2} strokeLinecap="round" />
      <ellipse cx={120} cy={152} rx={16} ry={3.4} fill={T.mist} {...OUTLINE} strokeWidth={1.2} />
      {/* water drop mark */}
      <path
        d="M120 159.5 C120 159.5 125.5 166 125.5 169.5 A5.5 5.5 0 0 1 114.5 169.5 C114.5 166 120 159.5 120 159.5 Z"
        fill={T.mist}
        {...OUTLINE}
        strokeWidth={1.2}
      />
      <ellipse cx={118} cy={169} rx={1.3} ry={2} fill={P.eyeShine} />
    </g>
  )
}

function Strawberry() {
  return (
    <g>
      <path
        d="M120 192 C108 188 104 176 106 168 C108 161 115 160 120 163 C125 160 132 161 134 168 C136 176 132 188 120 192 Z"
        fill={P.tongue}
        {...OUTLINE}
      />
      {(
        [
          [113, 170],
          [120, 168],
          [127, 170],
          [111, 178],
          [118, 176],
          [125, 178],
          [130, 175],
          [115, 184],
          [122, 184],
        ] as const
      ).map(([x, y]) => (
        <ellipse key={`${x}-${y}`} cx={x} cy={y} rx={0.9} ry={1.4} fill={P.furCream} />
      ))}
      <path
        d="M120 165 L111 159.5 L116.5 160.5 L113.5 153.5 L120 158.5 L126.5 153.5 L123.5 160.5 L129 159.5 Z"
        fill={T.tertiaryContainer}
        stroke={P.outline}
        strokeWidth={1}
        strokeLinejoin="round"
      />
      <path d="M120 158 L121.5 151.5" stroke={T.tertiaryContainer} strokeWidth={2} strokeLinecap="round" />
    </g>
  )
}

function HeartCup() {
  return (
    <g>
      {/* soft steam */}
      <path
        d="M113 150 C110 146.5 116 144 113 140 M127 150 C124 146.5 130 144 127 140"
        stroke={P.outline}
        strokeWidth={2}
        strokeLinecap="round"
        fill="none"
        opacity={0.8}
      />
      <path d="M137 164 C147 164 147 183 137 183" stroke={P.outline} strokeWidth={5.5} fill="none" />
      <path d="M137 164 C147 164 147 183 137 183" stroke={T.peach} strokeWidth={2.5} fill="none" />
      <rect x={103} y={155} width={34} height={37} rx={8} fill={T.peach} {...OUTLINE} />
      <ellipse cx={120} cy={156} rx={16} ry={3.2} fill={P.furShade} {...OUTLINE} strokeWidth={1.2} />
      <path
        d="M120 184 C111 178 110 171 115 169.5 C117.5 168.8 119.3 170 120 172 C120.7 170 122.5 168.8 125 169.5 C130 171 129 178 120 184 Z"
        fill={P.cheek}
        stroke={P.innerEar}
        strokeWidth={1}
        strokeLinejoin="round"
      />
    </g>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Floating props near the head.

function Tear() {
  return (
    <g>
      <path
        d="M90 116 C90 116 95 122.5 95 126 A5 5 0 0 1 85 126 C85 122.5 90 116 90 116 Z"
        fill={T.mist}
        {...OUTLINE}
        strokeWidth={1.2}
      />
      <ellipse cx={88.4} cy={125.2} rx={1.1} ry={1.7} fill={P.eyeShine} />
    </g>
  )
}

const STAR_C = { x: 194, y: 66, outer: 14, inner: 6.4 }
const STAR_POINTS: ReadonlyArray<readonly [number, number]> = Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5
  const r = i % 2 === 0 ? STAR_C.outer : STAR_C.inner
  return [r1(STAR_C.x + r * Math.cos(a)), r1(STAR_C.y + r * Math.sin(a))] as const
})

function Star() {
  return (
    <g>
      <polygon
        points={STAR_POINTS.map(([x, y]) => `${x},${y}`).join(' ')}
        fill={T.peach}
        stroke={P.innerEar}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <ellipse cx={190.5} cy={62} rx={1.6} ry={2.4} fill={P.eyeShine} opacity={0.9} />
    </g>
  )
}

function Question() {
  return (
    <g>
      <path
        d="M190 46 C190 38 206 38 206 46 C206 53 198 53 198 60 L198 63"
        stroke={T.primary}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <circle cx={198} cy={71} r={2.4} fill={T.primary} />
    </g>
  )
}

/** Three short curves beside the mouth, like sound waves (`speech`). */
const SPEECH_C = { x: 176, y: 136 }
const SPEECH_RADII = [10, 17, 24] as const

function arc(r: number) {
  const dx = r1(r * Math.cos(Math.PI / 6))
  const dy = r1(r * Math.sin(Math.PI / 6))
  return `M${SPEECH_C.x + dx} ${SPEECH_C.y - dy} A${r} ${r} 0 0 1 ${SPEECH_C.x + dx} ${SPEECH_C.y + dy}`
}

function Speech() {
  return (
    <g>
      {SPEECH_RADII.map((r, i) => (
        <path
          key={r}
          d={arc(r)}
          stroke={T.primary}
          strokeWidth={3}
          strokeLinecap="round"
          fill="none"
          opacity={1 - i * 0.2}
        />
      ))}
    </g>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Effects (front-most layer).

const SPARKLES: ReadonlyArray<{ x: number; y: number; r: number; fill: string; stroke: string }> = [
  { x: 40, y: 62, r: 10, fill: T.peach, stroke: P.innerEar },
  { x: 202, y: 54, r: 9, fill: T.primaryContainer, stroke: P.outline },
  { x: 208, y: 124, r: 7, fill: P.furCream, stroke: P.outline },
  { x: 32, y: 126, r: 6, fill: T.secondaryContainer, stroke: P.outline },
]

/** Four-point sparkle with concave sides. */
const sparklePath = (x: number, y: number, r: number) =>
  `M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r} Z`

function Sparkles() {
  return (
    <g>
      {SPARKLES.map((s, i) => (
        <g key={i} className="bn-loop bn-twinkle" style={stagger(i)}>
          <path d={sparklePath(s.x, s.y, s.r)} fill={s.fill} stroke={s.stroke} strokeWidth={1.2} strokeLinejoin="round" />
        </g>
      ))}
    </g>
  )
}

const ZS: ReadonlyArray<{ x: number; y: number; s: number }> = [
  { x: 164, y: 48, s: 8 },
  { x: 178, y: 35, s: 11 },
  { x: 195, y: 23, s: 14 },
]
const Z_STROKE = 2.5

function Zzz() {
  return (
    <g>
      {ZS.map((z, i) => (
        <g key={i} className="bn-loop bn-float" style={stagger(i)}>
          <path
            d={`M${z.x} ${z.y} h${z.s} L${z.x} ${z.y + z.s} h${z.s}`}
            stroke={T.primary}
            strokeWidth={Z_STROKE}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>
      ))}
    </g>
  )
}

/** Three dots rising to the upper left (`thought`). */
const THOUGHT_DOTS: ReadonlyArray<readonly [number, number, number]> = [
  [66, 66, 3],
  [54, 52, 4.5],
  [38, 34, 6.5],
]

function Thought() {
  return (
    <g>
      {THOUGHT_DOTS.map(([x, y, r]) => (
        <circle key={r} cx={x} cy={y} r={r} fill={T.lavender} stroke={P.outline} strokeWidth={1.2} />
      ))}
    </g>
  )
}

export interface ConfettiPiece {
  shape: 'rect' | 'circle'
  x: number
  y: number
  /** Static rotation in degrees (SVG attribute on the shape, not animated). */
  rot: number
  color: string
}

/** 12 confetti pieces in palette and token colors, spread around the bunny inside the safe area. */
export const CONFETTI_PIECES: readonly ConfettiPiece[] = [
  { shape: 'rect', x: 28, y: 46, rot: 20, color: T.primaryContainer },
  { shape: 'circle', x: 54, y: 32, rot: 0, color: T.peach },
  { shape: 'rect', x: 84, y: 34, rot: -30, color: T.tertiaryContainer },
  { shape: 'circle', x: 120, y: 27, rot: 0, color: P.tongue },
  { shape: 'rect', x: 160, y: 32, rot: 35, color: T.lavender },
  { shape: 'rect', x: 192, y: 38, rot: 45, color: P.cheek },
  { shape: 'circle', x: 214, y: 60, rot: 0, color: P.innerEar },
  { shape: 'rect', x: 24, y: 94, rot: -15, color: T.secondaryContainer },
  { shape: 'rect', x: 210, y: 104, rot: 30, color: T.peach },
  { shape: 'circle', x: 38, y: 142, rot: 0, color: T.primary },
  { shape: 'rect', x: 204, y: 152, rot: -40, color: T.primary },
  { shape: 'circle', x: 30, y: 186, rot: 0, color: P.innerEar },
]
const CONFETTI_W = 5
const CONFETTI_H = 9
const CONFETTI_R = 3.2
/** Half-diagonal of a rotated rect piece, so its bounds hold for any rotation. */
const CONFETTI_RECT_REACH = Math.hypot(CONFETTI_W / 2, CONFETTI_H / 2)

function Confetti() {
  return (
    <g>
      {CONFETTI_PIECES.map((c, i) => (
        <g key={i} className="bn-loop bn-drift" style={stagger(i)} data-confetti={i}>
          {c.shape === 'rect' ? (
            <rect
              x={c.x - CONFETTI_W / 2}
              y={c.y - CONFETTI_H / 2}
              width={CONFETTI_W}
              height={CONFETTI_H}
              rx={1.2}
              transform={`rotate(${c.rot} ${c.x} ${c.y})`}
              fill={c.color}
            />
          ) : (
            <circle cx={c.x} cy={c.y} r={CONFETTI_R} fill={c.color} />
          )}
        </g>
      ))}
    </g>
  )
}

// ---------------------------------------------------------------------------------------------------------------

export const PROP_DEFS: Record<PropName, PropDef> = {
  cup: { layer: 'prop', bounds: { x: 103, y: 138, w: 34, h: 54 }, origin: { x: 120, y: 172 }, Art: Cup },
  food: { layer: 'prop', bounds: { x: 104, y: 150, w: 32, h: 43 }, origin: { x: 120, y: 172 }, Art: Strawberry },
  heartCup: { layer: 'prop', bounds: { x: 102, y: 139, w: 47, h: 54 }, origin: { x: 120, y: 172 }, Art: HeartCup },
  tear: { layer: 'prop', bounds: { x: 84, y: 115, w: 12, h: 17 }, origin: { x: 90, y: 116 }, Art: Tear },
  star: {
    layer: 'prop',
    bounds: boundsOf(STAR_POINTS.map(([x, y]) => [x, y, 1] as const)),
    origin: { x: STAR_C.x, y: STAR_C.y },
    Art: Star,
  },
  question: { layer: 'prop', bounds: { x: 188, y: 38, w: 20, h: 36 }, origin: { x: 198, y: 56 }, Art: Question },
  speech: {
    layer: 'prop',
    bounds: { x: 183, y: 122, w: 19, h: 28 },
    origin: { x: SPEECH_C.x, y: SPEECH_C.y },
    Art: Speech,
  },
  thought: {
    layer: 'effects',
    bounds: boundsOf(THOUGHT_DOTS.map(([x, y, r]) => [x, y, r + 0.6] as const)),
    origin: { x: 66, y: 66 },
    Art: Thought,
  },
  sparkles: {
    layer: 'effects',
    bounds: boundsOf(SPARKLES.map((s) => [s.x, s.y, s.r + 0.6] as const)),
    origin: { x: 120, y: 96 },
    loop: 'twinkle',
    Art: Sparkles,
  },
  zzz: {
    layer: 'effects',
    bounds: boundsOf(
      ZS.flatMap((z) => [
        [z.x, z.y, Z_STROKE / 2] as const,
        [z.x + z.s, z.y + z.s, Z_STROKE / 2] as const,
      ]),
    ),
    origin: { x: 164, y: 56 },
    loop: 'float',
    Art: Zzz,
  },
  confetti: {
    layer: 'effects',
    bounds: boundsOf(
      CONFETTI_PIECES.map((c) => [c.x, c.y, c.shape === 'rect' ? CONFETTI_RECT_REACH : CONFETTI_R] as const),
    ),
    origin: { x: 120, y: 120 },
    loop: 'drift',
    Art: Confetti,
  },
}

/** One prop, always rendered; `active` switches it by opacity and a scale pop. */
export function StateProp({ kind, active }: { kind: PropName; active: boolean }) {
  const def = PROP_DEFS[kind]
  const style: CSSProperties = {
    opacity: active ? 1 : 0,
    transform: active ? PROP_SHOWN_TRANSFORM : PROP_HIDDEN_TRANSFORM,
    transformBox: 'view-box',
    transformOrigin: `${def.origin.x}px ${def.origin.y}px`,
  }
  const { Art } = def
  return (
    <g
      className="bn-variant bn-prop"
      data-prop={kind}
      data-active={active ? 'true' : 'false'}
      data-loop={def.loop}
      aria-hidden="true"
      style={style}
    >
      <Art />
    </g>
  )
}

/** Every prop of one layer, in PROP_KINDS order; only `active` is visible. BunnyFigure wraps it in its layer `<g>`. */
export function StatePropLayer({ layer, active }: { layer: PropLayerName; active: PropKind }) {
  return (
    <>
      {PROP_KINDS.filter((k) => PROP_DEFS[k].layer === layer).map((k) => (
        <StateProp key={k} kind={k} active={k === active} />
      ))}
    </>
  )
}
