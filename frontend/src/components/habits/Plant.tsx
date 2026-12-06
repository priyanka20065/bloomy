import { useId, type ReactNode } from 'react'
import { useReducedMotion } from '../../lib/bunny/motion'
import { PLANTS, STAGE_LABEL, type GrowthStage, type PlantKind } from '../../lib/habits'

export function plantLabel(kind: PlantKind, stage: GrowthStage, thirsty = false): string {
  const name = PLANTS.find((p) => p.id === kind)?.label ?? kind
  return `${name}, ${STAGE_LABEL[stage]}${thirsty ? ', needs water' : ''}`
}

const GREEN = '#8fc08a'
const GREEN_DARK = '#6ea36d'
const GREEN_LIGHT = '#b5dba9'
const BASE_X = 60
const BASE_Y = 90

/** Per-kind sway timing so a garden does not move in lockstep (period 4.4–5.8 s). */
const SWAY: Record<PlantKind, { dur: number; begin: number }> = {
  sunflower: { dur: 5.2, begin: 0 },
  tulip: { dur: 4.6, begin: -1.2 },
  daisy: { dur: 5.6, begin: -2.4 },
  rose: { dur: 4.4, begin: -0.7 },
  lavender: { dur: 5.8, begin: -3.1 },
  cactus: { dur: 5.0, begin: -1.9 },
}

const BUD_COLOR: Record<PlantKind, string> = {
  sunflower: '#f6c945',
  tulip: '#f08a8f',
  daisy: '#fffaf5',
  rose: '#e56a86',
  lavender: '#b79ae0',
  cactus: '#f4a1c0',
}

function Leaf({ x, y, rot, rx = 9, ry = 4.5 }: { x: number; y: number; rot: number; rx?: number; ry?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      <ellipse cx={rx} cy={0} rx={rx} ry={ry} fill={GREEN} />
      <ellipse cx={rx} cy={-ry * 0.35} rx={rx * 0.7} ry={ry * 0.3} fill={GREEN_LIGHT} opacity={0.7} />
    </g>
  )
}

function Stem({ top }: { top: number }) {
  return <path d={`M${BASE_X} ${BASE_Y} L${BASE_X} ${top}`} stroke={GREEN_DARK} strokeWidth={4} strokeLinecap="round" fill="none" />
}

/** Petals evenly spaced around a centre. */
function Petals({ cx, cy, n, dist, rx, ry, fill }: { cx: number; cy: number; n: number; dist: number; rx: number; ry: number; fill: string }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <ellipse key={i} cx={cx} cy={cy - dist} rx={rx} ry={ry} fill={fill} transform={`rotate(${(360 / n) * i} ${cx} ${cy})`} />
      ))}
    </>
  )
}

function Bloom({ kind, cx, cy }: { kind: PlantKind; cx: number; cy: number }): ReactNode {
  switch (kind) {
    case 'sunflower':
      return (
        <>
          <Petals cx={cx} cy={cy} n={12} dist={12} rx={4.2} ry={8} fill="#f6c945" />
          <Petals cx={cx} cy={cy} n={12} dist={10} rx={3.4} ry={6} fill="#fbdc72" />
          <circle cx={cx} cy={cy} r={9} fill="#8a5a3c" />
          <circle cx={cx - 2} cy={cy - 2} r={4} fill="#a87450" opacity={0.7} />
        </>
      )
    case 'tulip':
      return (
        <>
          <path d={`M${cx - 13} ${cy - 10} Q${cx - 15} ${cy + 10} ${cx} ${cy + 13} Q${cx + 15} ${cy + 10} ${cx + 13} ${cy - 10} L${cx + 6} ${cy - 3} L${cx} ${cy - 14} L${cx - 6} ${cy - 3} Z`} fill="#f08a8f" />
          <path d={`M${cx - 6} ${cy - 3} L${cx} ${cy - 14} L${cx + 6} ${cy - 3} Q${cx} ${cy + 8} ${cx - 6} ${cy - 3} Z`} fill="#f7a8ab" />
          <ellipse cx={cx - 6} cy={cy + 2} rx={2.5} ry={5} fill="#fff" opacity={0.35} />
        </>
      )
    case 'daisy':
      return (
        <>
          <Petals cx={cx} cy={cy} n={10} dist={11} rx={4} ry={8} fill="#fffaf5" />
          <Petals cx={cx} cy={cy} n={10} dist={11} rx={2} ry={5} fill="#f3e6df" />
          <circle cx={cx} cy={cy} r={6.5} fill="#f6c945" />
          <circle cx={cx - 1.5} cy={cy - 1.5} r={2.5} fill="#fbdc72" />
        </>
      )
    case 'rose':
      return (
        <>
          <circle cx={cx} cy={cy} r={13} fill="#e56a86" />
          <circle cx={cx} cy={cy} r={9.5} fill="#ef8199" />
          <path d={`M${cx} ${cy} m-3 0 a3 3 0 1 1 3 3 a6 6 0 1 1 -6 -6 a9 9 0 0 1 12 6`} stroke="#c94f6c" strokeWidth={2} strokeLinecap="round" fill="none" />
          <ellipse cx={cx - 5} cy={cy - 6} rx={3.5} ry={2} fill="#fff" opacity={0.3} />
        </>
      )
    case 'lavender':
      return (
        <>
          {[-9, 0, 9].map((dx) => (
            <g key={dx} transform={`rotate(${dx * 1.6} ${cx} ${cy + 18})`}>
              {[0, 1, 2, 3, 4].map((i) => (
                <g key={i}>
                  <ellipse cx={cx - 2.4 + (dx === 0 ? 0 : dx / 5)} cy={cy + 14 - i * 6.5} rx={2.6} ry={3.2} fill={i % 2 ? '#b79ae0' : '#a283d6'} />
                  <ellipse cx={cx + 2.4 + (dx === 0 ? 0 : dx / 5)} cy={cy + 11 - i * 6.5} rx={2.6} ry={3.2} fill={i % 2 ? '#a283d6' : '#c4aee9'} />
                </g>
              ))}
            </g>
          ))}
        </>
      )
    case 'cactus':
      return (
        <>
          <Petals cx={cx} cy={cy} n={6} dist={5} rx={3.6} ry={5.5} fill="#f4a1c0" />
          <circle cx={cx} cy={cy} r={3.2} fill="#fbd24f" />
        </>
      )
  }
}

function Bud({ kind, cx, cy }: { kind: PlantKind; cx: number; cy: number }): ReactNode {
  const c = BUD_COLOR[kind]
  if (kind === 'lavender') {
    return (
      <>
        {[0, 1, 2].map((i) => (
          <ellipse key={i} cx={cx + (i % 2 ? 2 : -2)} cy={cy + 6 - i * 6} rx={2.8} ry={3.4} fill={i % 2 ? '#b79ae0' : '#a283d6'} />
        ))}
      </>
    )
  }
  return (
    <>
      <ellipse cx={cx} cy={cy} rx={8} ry={10} fill={c} />
      <ellipse cx={cx - 2.5} cy={cy - 3} rx={2.5} ry={4} fill="#fff" opacity={0.35} />
      <path d={`M${cx - 8} ${cy + 3} Q${cx} ${cy + 14} ${cx + 8} ${cy + 3} Q${cx} ${cy + 6} ${cx - 8} ${cy + 3} Z`} fill={GREEN} />
    </>
  )
}

function Cactus({ stage }: { stage: GrowthStage }) {
  const top = stage === 2 ? 58 : 46
  return (
    <>
      <rect x={BASE_X - 11} y={top} width={22} height={BASE_Y - top + 2} rx={11} fill={GREEN} />
      <rect x={BASE_X - 6} y={top + 4} width={5} height={BASE_Y - top - 10} rx={2.5} fill={GREEN_LIGHT} opacity={0.6} />
      {stage >= 3 && (
        <>
          <path d={`M${BASE_X - 10} 74 h-6 a5 5 0 0 1 -5 -5 v-8`} stroke={GREEN} strokeWidth={7} strokeLinecap="round" fill="none" />
          <path d={`M${BASE_X + 10} 70 h6 a5 5 0 0 0 5 -5 v-6`} stroke={GREEN} strokeWidth={7} strokeLinecap="round" fill="none" />
        </>
      )}
      {[-3, 4].map((dx, i) => (
        <path key={dx} d={`M${BASE_X + dx} ${top + 14 + i * 9} l2 -2`} stroke="#fff" strokeWidth={1.4} strokeLinecap="round" opacity={0.8} />
      ))}
    </>
  )
}

function PlantBody({ kind, stage }: { kind: PlantKind; stage: GrowthStage }): ReactNode {
  if (stage === 0) {
    return (
      <>
        <ellipse cx={BASE_X} cy={BASE_Y + 2} rx={4.5} ry={3} fill="#8a5a3c" />
        <ellipse cx={BASE_X - 1} cy={BASE_Y + 1} rx={1.6} ry={1} fill="#b98562" />
        <path d={`M${BASE_X + 6} ${BASE_Y + 1} q3 -5 6 -3 q-2 4 -6 3 Z`} fill={GREEN} />
      </>
    )
  }
  if (stage === 1) {
    return (
      <>
        <Stem top={72} />
        <Leaf x={BASE_X} y={74} rot={-155} rx={11} ry={5.5} />
        <Leaf x={BASE_X} y={74} rot={-25} rx={11} ry={5.5} />
      </>
    )
  }
  if (kind === 'cactus') {
    return (
      <>
        <Cactus stage={stage} />
        {stage === 3 && <Bud kind={kind} cx={BASE_X} cy={42} />}
        {stage === 4 && <Bloom kind={kind} cx={BASE_X} cy={42} />}
      </>
    )
  }
  const headY = 38
  const top = stage === 2 ? 56 : headY + 4
  return (
    <>
      <Stem top={top} />
      <Leaf x={BASE_X} y={82} rot={-160} rx={12} ry={5.5} />
      <Leaf x={BASE_X} y={78} rot={-20} rx={12} ry={5.5} />
      {stage >= 2 && <Leaf x={BASE_X} y={top + 10} rot={-145} rx={9} ry={4.5} />}
      {stage >= 2 && <Leaf x={BASE_X} y={top + 6} rot={-35} rx={9} ry={4.5} />}
      {stage === 2 && <ellipse cx={BASE_X} cy={top - 3} rx={5} ry={6} fill={GREEN_LIGHT} />}
      {stage === 3 && <Bud kind={kind} cx={BASE_X} cy={headY} />}
      {stage === 4 && <Bloom kind={kind} cx={BASE_X} cy={kind === 'lavender' ? headY - 6 : headY} />}
    </>
  )
}

export function Plant({
  kind,
  stage,
  thirsty = false,
  size = 96,
  animate = true,
  className,
  title,
}: {
  kind: PlantKind
  stage: GrowthStage
  thirsty?: boolean
  size?: number
  animate?: boolean
  className?: string
  title?: string
}) {
  const reduced = useReducedMotion()
  const moving = animate && !reduced
  const uid = useId().replace(/:/g, '')
  const sway = SWAY[kind]
  const droop = thirsty && stage > 0
  const shift = kind === 'cactus' ? 6 : 12
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={title ?? plantLabel(kind, stage, thirsty)}
      className={className}
    >
      <defs>
        <linearGradient id={`${uid}-pot`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e9a37f" />
          <stop offset="1" stopColor="#c9704f" />
        </linearGradient>
        <linearGradient id={`${uid}-soil`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8a5a3c" />
          <stop offset="1" stopColor="#6e4730" />
        </linearGradient>
      </defs>
      {/* Plant (sways and droops; the pot stays put) */}
      <g aria-hidden="true" style={thirsty ? { filter: 'saturate(0.55) brightness(1.05)' } : undefined} opacity={thirsty ? 0.85 : 1}>
        <g transform={droop ? `rotate(${shift} ${BASE_X} ${BASE_Y})` : undefined}>
          <g>
            {moving && (
              <animateTransform
                attributeName="transform"
                type="rotate"
                values={`-2.5 ${BASE_X} ${BASE_Y};2.5 ${BASE_X} ${BASE_Y};-2.5 ${BASE_X} ${BASE_Y}`}
                keyTimes="0;0.5;1"
                calcMode="spline"
                keySplines="0.45 0 0.55 1;0.45 0 0.55 1"
                dur={`${sway.dur}s`}
                begin={`${sway.begin}s`}
                repeatCount="indefinite"
              />
            )}
            <PlantBody kind={kind} stage={stage} />
          </g>
        </g>
      </g>
      {/* Pot and soil */}
      <g aria-hidden="true">
        <ellipse cx={60} cy={113} rx={30} ry={4} fill="#000" opacity={0.08} />
        <path d="M34 92 H86 L80 111 Q79 113 76 113 H44 Q41 113 40 111 Z" fill={`url(#${uid}-pot)`} />
        <rect x={31} y={86} width={58} height={11} rx={5.5} fill="#d98863" />
        <rect x={34} y={88} width={20} height={2.4} rx={1.2} fill="#fff" opacity={0.3} />
        <ellipse cx={60} cy={88.5} rx={26} ry={4} fill={`url(#${uid}-soil)`} />
        {thirsty && (
          <path d="M46 88.5 l5 1.5 l-2 1.5 l6 1 M70 88 l-4 1.8 l3 1" stroke="#c9a283" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        )}
      </g>
    </svg>
  )
}
