/**
 * Item layers for the SVG bunny (Requirements 1.4, 1.8, 1.9, 9.4).
 *
 * Every non-`none` Item_Catalog entry has an original vector drawing here, placed in the bunny's
 * 240×240 viewBox and drawn only in BUNNY_PALETTE and ITEM_TOKENS colors. Each layer root is a
 * `<g data-item={id}>`. `bounds` is the static bounding box of the drawing (strokes included);
 * it lies inside the safe area (x 16..224, y 20..232), or inside 0..240 for backgrounds, so any
 * combination of one item per category stays inside the viewBox.
 *
 * Shapes avoid `transform` and arc commands so the bounds can be checked from the markup.
 */
import { useId, type JSX } from 'react'
import type { ItemId } from '../../lib/bunny/catalog'
import { BUNNY_PALETTE as P, ITEM_TOKENS as T } from './palette'

/** Layer group in BunnyFigure (`data-layer` value) that an item is drawn into. */
export type ItemLayerGroup = 'background' | 'outfit' | 'accessory-face' | 'bow' | 'hat' | 'accessory-body'

export interface ItemBounds {
  x: number
  y: number
  w: number
  h: number
}

export interface ItemLayerDef {
  /** Static bounding box of the drawing in viewBox units, checked in tests against the safe area. */
  bounds: ItemBounds
  /** Crop used to draw the swatch. */
  swatchViewBox: string
  /** Layer group in BunnyFigure that renders this item. */
  group: ItemLayerGroup
  Layer: (p: { idPrefix: string }) => JSX.Element
}

/** Area every non-background item stays inside at rest: x 16..224, y 20..232. */
export const SAFE_AREA: ItemBounds = { x: 16, y: 20, w: 208, h: 212 }
/** Backgrounds fill the whole viewBox. */
export const BACKGROUND_AREA: ItemBounds = { x: 0, y: 0, w: 240, h: 240 }

/** `useId()` output with every character outside [A-Za-z0-9_-] removed, for gradient and clip ids. */
export const toIdPrefix = (raw: string): string => raw.replace(/[^A-Za-z0-9_-]/g, '')

type Draw = (p: { idPrefix: string }) => JSX.Element

const r2 = (n: number) => Math.round(n * 100) / 100
const slug = (id: string) => id.replace(/[^A-Za-z0-9]/g, '')

const LINE = { stroke: P.outline, strokeWidth: 1.2, strokeLinejoin: 'round', strokeLinecap: 'round' } as const

// ---------------------------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------------------------

/** Petals on a ring around (cx, cy). Extent from the center: d + r + sw / 2. */
function Blossom(p: { cx: number; cy: number; r: number; d: number; petal: string; center: string; n?: number; sw?: number }) {
  const n = p.n ?? 5
  const sw = p.sw ?? 0.8
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
        return (
          <circle
            key={i}
            cx={r2(p.cx + p.d * Math.cos(a))}
            cy={r2(p.cy + p.d * Math.sin(a))}
            r={p.r}
            fill={p.petal}
            stroke={P.outline}
            strokeWidth={sw}
          />
        )
      })}
      <circle cx={p.cx} cy={p.cy} r={r2(p.r * 0.65)} fill={p.center} />
    </g>
  )
}

function starPoints(cx: number, cy: number, outer: number, inner: number, n = 5): string {
  return Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / n
    const rad = i % 2 ? inner : outer
    return `${r2(cx + rad * Math.cos(a))},${r2(cy + rad * Math.sin(a))}`
  }).join(' ')
}

/** Four-point twinkle of half-size s. */
const sparkle = (x: number, y: number, s: number) =>
  `M${x} ${y - s} Q${x} ${y} ${x + s} ${y} Q${x} ${y} ${x} ${y + s} Q${x} ${y} ${x - s} ${y} Q${x} ${y} ${x} ${y - s} Z`

/** Rain drop of height 7 around (x, y). */
const drop = (x: number, y: number) =>
  `M${x} ${y - 4} C${x + 3} ${y} ${x + 3} ${y + 3} ${x} ${y + 3} C${x - 3} ${y + 3} ${x - 3} ${y} ${x} ${y - 4} Z`

/** Upper semicircle (cubic approximation). Extent: x cx±r, y cy-r..cy. */
function semicircle(cx: number, cy: number, r: number): string {
  const k = r2(r * 0.5523)
  return `M${cx - r} ${cy} C${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} C${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy}`
}

/** Puffy cloud. Extent: x cx±24s, y cy-20s..cy+12s. */
function Cloud({ cx, cy, s, fill = T.cream, opacity = 0.95 }: { cx: number; cy: number; s: number; fill?: string; opacity?: number }) {
  return (
    <g fill={fill} opacity={opacity}>
      <circle cx={r2(cx - 14 * s)} cy={cy} r={r2(10 * s)} />
      <circle cx={cx} cy={r2(cy - 6 * s)} r={r2(14 * s)} />
      <circle cx={r2(cx + 14 * s)} cy={cy} r={r2(10 * s)} />
      <ellipse cx={cx} cy={r2(cy + 4 * s)} rx={r2(24 * s)} ry={r2(8 * s)} />
    </g>
  )
}

/** Full-viewBox vertical gradient. */
function Sky({ id, top, bottom }: { id: string; top: string; bottom: string }) {
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={top} />
          <stop offset="1" stopColor={bottom} />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="240" height="240" fill={`url(#${id})`} />
    </>
  )
}

/**
 * Body garment covering the body ellipse (cx120 cy184 rx52 ry44) down to a hem that leaves the feet
 * visible. The top edge sits behind the head. Extent: x 68..172, y 140..222 (+0.6 stroke).
 */
const GARMENT = 'M78 156 C70 172 68 196 76 212 Q120 222 164 212 C172 196 170 172 162 156 Q120 140 78 156 Z'
const GARMENT_HEM = 'M78 208 Q120 218 162 208'
const GARMENT_BOUNDS: ItemBounds = { x: 66, y: 138, w: 108, h: 88 }
const GARMENT_SWATCH = '56 132 128 100'

/** Hair bow tied at the left ear base (92, 70). Extent: x 76..108, y 60..85 (+0.6 stroke). */
function HairBow({ fill, fold, knot, children }: { fill: string; fold: string; knot: string; children?: JSX.Element }) {
  return (
    <g {...LINE}>
      <path d="M90 72 L84 84 L88 83 L91 85 Z" fill={fill} />
      <path d="M94 72 L100 84 L96 83 L93 85 Z" fill={fill} />
      <path d="M92 70 C84 60 76 62 78 70 C80 78 86 78 92 70 Z" fill={fill} />
      <path d="M92 70 C100 60 108 62 106 70 C104 78 98 78 92 70 Z" fill={fill} />
      <path d="M89 70 Q84 67 81 70" fill="none" stroke={fold} />
      <path d="M95 70 Q100 67 103 70" fill="none" stroke={fold} />
      {children}
      <circle cx="92" cy="70" r="3.5" fill={knot} />
    </g>
  )
}
const BOW_BOUNDS: ItemBounds = { x: 74, y: 58, w: 36, h: 30 }
const BOW_SWATCH = '68 48 48 48'

// ---------------------------------------------------------------------------------------------
// Outfits
// ---------------------------------------------------------------------------------------------

/** Neck bow tucked under the chin at (120, 174), where it shows below the head ellipse. */
const NeckBow: Draw = () => (
  <g {...LINE}>
    <path d="M118 176 L112 189 L116 187 L119 190 Z" fill={T.primaryContainer} />
    <path d="M122 176 L128 189 L124 187 L121 190 Z" fill={T.primaryContainer} />
    <path d="M120 174 C114 166 104 166 104 174 C104 182 114 182 120 174 Z" fill={T.primaryContainer} />
    <path d="M120 174 C126 166 136 166 136 174 C136 182 126 182 120 174 Z" fill={T.primaryContainer} />
    <path d="M117 174 Q112 171 108 174" fill="none" stroke={T.blush} />
    <path d="M123 174 Q128 171 132 174" fill="none" stroke={T.blush} />
    <circle cx="120" cy="174" r="4" fill={T.blush} />
  </g>
)

const CROWN_SPOTS: [number, number][] = [
  [72, 68],
  [88, 64],
  [104, 61],
  [120, 60],
  [136, 61],
  [152, 64],
  [168, 68],
]
const CROWN_COLORS = [T.primaryContainer, T.lavender, T.peach, T.secondaryContainer, T.peach, T.lavender, T.primaryContainer]

/** Seven blossoms on a vine across the head top, y 52..76. */
const FlowerCrown: Draw = () => (
  <g>
    <polyline
      points="72,69 88,65 104,62 120,61 136,62 152,65 168,69"
      fill="none"
      stroke={T.tertiaryContainer}
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {[80, 96, 112, 128, 144, 160].map((x, i) => (
      <ellipse key={x} cx={x} cy={[67, 63.5, 61.5, 61.5, 63.5, 67][i]} rx="3.2" ry="1.6" fill={T.sage} stroke={T.tertiaryContainer} strokeWidth="0.6" />
    ))}
    {CROWN_SPOTS.map(([cx, cy], i) => (
      <Blossom key={cx} cx={cx} cy={cy} r={3} d={3.6} petal={CROWN_COLORS[i]} center={T.cream} />
    ))}
  </g>
)

const Hoodie: Draw = () => (
  <g {...LINE}>
    <path d={GARMENT} fill={T.primaryContainer} />
    <path d="M82 154 Q120 176 158 154" fill="none" stroke={T.blush} strokeWidth="5" />
    <path d="M96 194 L144 194 L150 210 Q120 216 90 210 Z" fill={T.blush} />
    <path d={GARMENT_HEM} fill="none" stroke={T.blush} strokeWidth="3" />
    <g stroke={T.cream} strokeWidth="1.6">
      <line x1="112" y1="166" x2="110" y2="184" />
      <line x1="128" y1="166" x2="130" y2="184" />
    </g>
    <circle cx="110" cy="185.5" r="1.8" fill={T.cream} />
    <circle cx="130" cy="185.5" r="1.8" fill={T.cream} />
  </g>
)

const Raincoat: Draw = () => (
  <g {...LINE}>
    <path d={GARMENT} fill={T.mist} />
    <path d={GARMENT_HEM} fill="none" stroke={T.tertiaryContainer} strokeWidth="3" />
    <line x1="120" y1="170" x2="120" y2="214" />
    <path d="M102 160 L116 170 L104 176 Z" fill={T.mist} />
    <path d="M138 160 L124 170 L136 176 Z" fill={T.mist} />
    {[182, 194, 206].map((y) => (
      <circle key={y} cx="126" cy={y} r="2.4" fill={T.primaryContainer} />
    ))}
    <g fill={T.lavender} stroke="none">
      <path d={drop(88, 194)} />
      <path d={drop(152, 188)} />
      <path d={drop(100, 208)} />
      <path d={drop(146, 206)} />
    </g>
  </g>
)

const CozyPajamas: Draw = ({ idPrefix }) => {
  const clip = `${idPrefix}-${slug('outfit:cozy pajamas')}-clip`
  return (
    <g>
      <defs>
        <clipPath id={clip}>
          <path d={GARMENT} />
        </clipPath>
      </defs>
      <path d={GARMENT} fill={T.lavender} />
      <g clipPath={`url(#${clip})`} fill={T.secondaryContainer}>
        {[150, 162, 174, 186, 198, 210].map((y) => (
          <rect key={y} x="66" y={y} width="108" height="5" />
        ))}
      </g>
      <path d={GARMENT} fill="none" {...LINE} />
      <path d="M104 162 Q112 172 120 168 Q128 172 136 162" fill="none" stroke={T.cream} strokeWidth="3" strokeLinecap="round" />
      <circle cx="120" cy="184" r="2.2" fill={T.cream} {...LINE} strokeWidth="0.8" />
      <circle cx="120" cy="198" r="2.2" fill={T.cream} {...LINE} strokeWidth="0.8" />
    </g>
  )
}

const StarSweater: Draw = () => (
  <g {...LINE}>
    <path d={GARMENT} fill={T.peach} />
    <path d="M96 162 Q120 176 144 162" fill="none" stroke={T.primaryContainer} strokeWidth="3" />
    <path d={GARMENT_HEM} fill="none" stroke={T.primaryContainer} strokeWidth="3" />
    <polygon points={starPoints(120, 194, 13, 5.6)} fill={T.primaryContainer} strokeWidth="0.8" />
    <g fill={T.cream} strokeWidth="0.6">
      <polygon points={starPoints(92, 186, 4.5, 2)} />
      <polygon points={starPoints(150, 200, 4.5, 2)} />
      <polygon points={starPoints(98, 206, 4, 1.8)} />
    </g>
  </g>
)

// ---------------------------------------------------------------------------------------------
// Bows (left ear base)
// ---------------------------------------------------------------------------------------------

const PinkRibbon: Draw = () => <HairBow fill={T.primaryContainer} fold={T.blush} knot={T.blush} />

const PolkaDotBow: Draw = () => (
  <HairBow fill={T.lavender} fold={T.secondaryContainer} knot={T.secondaryContainer}>
    <g fill={T.cream} stroke="none">
      {[
        [83, 66.5],
        [81, 72],
        [87, 74],
        [101, 66.5],
        [103, 72],
        [97, 74],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.3" />
      ))}
    </g>
  </HairBow>
)

const DaisyBow: Draw = () => (
  <g>
    <HairBow fill={T.sage} fold={T.tertiaryContainer} knot={T.peach} />
    <Blossom cx={92} cy={70} r={2.2} d={4} n={8} sw={0.6} petal={T.cream} center={T.peach} />
  </g>
)

// ---------------------------------------------------------------------------------------------
// Hats (ears are drawn behind the hat)
// ---------------------------------------------------------------------------------------------

const PartyHat: Draw = () => (
  <g {...LINE}>
    <path d="M100 72 L120 27 L140 72 Q120 77 100 72 Z" fill={T.primaryContainer} />
    <g stroke="none">
      <circle cx="112" cy="62" r="2.2" fill={T.cream} />
      <circle cx="127" cy="55" r="2" fill={T.lavender} />
      <circle cx="118" cy="44" r="1.8" fill={T.cream} />
      <circle cx="130" cy="66" r="2" fill={T.lavender} />
    </g>
    <path d="M100 72 Q120 77 140 72" fill="none" stroke={T.secondaryContainer} strokeWidth="3" />
    <circle cx="120" cy="27" r="5.5" fill={T.peach} />
  </g>
)

const SleepCap: Draw = () => (
  <g {...LINE}>
    <path d="M76 66 C78 40 110 26 140 30 C156 32 164 36 168 40 C158 44 152 52 162 64 Z" fill={T.lavender} />
    <g fill={T.cream} stroke="none">
      <path d={sparkle(100, 48, 2.6)} />
      <path d={sparkle(122, 40, 2.2)} />
      <path d={sparkle(144, 46, 2.4)} />
      <circle cx="116" cy="56" r="1.4" />
    </g>
    <path d="M72 66 Q120 56 168 66 L168 76 Q120 68 72 76 Z" fill={T.cream} />
    <circle cx="168" cy="40" r="6" fill={T.cream} />
  </g>
)

const SunHat: Draw = () => (
  <g {...LINE}>
    <ellipse cx="120" cy="74" rx="66" ry="11" fill={T.peach} />
    <path d="M72 77 Q120 84 168 77" fill="none" stroke={T.cream} strokeWidth="1" />
    <path d="M90 73 C90 46 150 46 150 73 Z" fill={T.peach} />
    <path d="M90.4 64 L149.6 64 L150 73 L90 73 Z" fill={T.primaryContainer} />
    <Blossom cx={140} cy={68} r={2} d={2.6} sw={0.6} petal={T.cream} center={T.peach} />
  </g>
)

const ChefHat: Draw = () => (
  <g>
    <g {...LINE} fill={T.cream}>
      <circle cx="104" cy="42" r="13" />
      <circle cx="120" cy="33" r="12" />
      <circle cx="136" cy="42" r="13" />
    </g>
    <g fill={T.cream}>
      <circle cx="104" cy="42" r="11.8" />
      <circle cx="120" cy="33" r="10.8" />
      <circle cx="136" cy="42" r="11.8" />
    </g>
    <rect x="98" y="50" width="44" height="22" rx="3" fill={T.cream} {...LINE} />
    <g stroke={P.outline} strokeWidth="0.8" strokeLinecap="round">
      <line x1="110" y1="54" x2="110" y2="68" />
      <line x1="120" y1="54" x2="120" y2="68" />
      <line x1="130" y1="54" x2="130" y2="68" />
    </g>
  </g>
)

// ---------------------------------------------------------------------------------------------
// Accessories
// ---------------------------------------------------------------------------------------------

/** Round glasses over eyes at about (96, 112) and (144, 112). */
const Glasses: Draw = () => (
  <g fill="none" stroke={T.primary} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="96" cy="112" r="10.5" fill={T.mist} fillOpacity="0.35" />
    <circle cx="144" cy="112" r="10.5" fill={T.mist} fillOpacity="0.35" />
    <path d="M106.5 110 Q120 104 133.5 110" />
    <line x1="85.5" y1="109" x2="68" y2="105" />
    <line x1="154.5" y1="109" x2="172" y2="105" />
    <g stroke={T.cream} strokeWidth="1.5">
      <line x1="90" y1="107" x2="93" y2="104" />
      <line x1="138" y1="107" x2="141" y2="104" />
    </g>
  </g>
)

const Scarf: Draw = () => (
  <g {...LINE}>
    <path d="M76 150 Q120 168 164 150 L166 160 Q120 180 74 160 Z" fill={T.primaryContainer} />
    <path d="M134 162 L146 162 L150 178 L136 178 Z" fill={T.primaryContainer} />
    <g stroke={T.blush} strokeWidth="2">
      <line x1="135.5" y1="167" x2="146.5" y2="167" />
      <line x1="136" y1="172" x2="147.5" y2="172" />
    </g>
    <g strokeWidth="1">
      <line x1="138" y1="178" x2="137.5" y2="182" />
      <line x1="142" y1="178" x2="142" y2="182" />
      <line x1="147" y1="178" x2="147.5" y2="182" />
    </g>
  </g>
)

const HeartBadge: Draw = () => (
  <g>
    <circle cx="152" cy="192" r="9" fill={T.cream} stroke={T.primaryContainer} strokeWidth="1.5" />
    <circle cx="152" cy="192" r="6.8" fill="none" stroke={T.blush} strokeWidth="0.8" />
    <path d="M152 197 C144 191 146 184 152 188 C158 184 160 191 152 197 Z" fill={T.primaryContainer} />
  </g>
)

const WaterBottle: Draw = () => (
  <g {...LINE}>
    <rect x="195" y="175" width="10" height="8" fill={T.cream} />
    <rect x="188" y="182" width="24" height="42" rx="6" fill={T.cream} />
    <rect x="191" y="198" width="18" height="23" rx="4" fill={T.mist} stroke="none" />
    <path d="M200 205 C196 202 197 199 200 201 C203 199 204 202 200 205 Z" fill={T.primaryContainer} stroke="none" />
    <line x1="193" y1="187" x2="193" y2="195" stroke={T.mist} strokeWidth="2" />
    <rect x="192" y="168" width="16" height="7" rx="2" fill={T.primaryContainer} />
  </g>
)

const BLANKET = 'M72 152 Q120 172 168 152 C178 170 178 192 170 206 Q158 212 150 204 L132 186 Q120 180 108 186 L90 204 Q82 212 70 206 C62 192 62 170 72 152 Z'

/** Shawl over the shoulders, open in the middle so the belly shows. */
const CozyBlanket: Draw = ({ idPrefix }) => {
  const clip = `${idPrefix}-${slug('accessory:cozy blanket')}-clip`
  return (
    <g>
      <defs>
        <clipPath id={clip}>
          <path d={BLANKET} />
        </clipPath>
      </defs>
      <path d={BLANKET} fill={T.blush} />
      <g clipPath={`url(#${clip})`} stroke={T.primaryContainer} strokeWidth="3" opacity="0.7">
        {[80, 100, 120, 140, 160].map((x) => (
          <line key={x} x1={x} y1="150" x2={x} y2="212" />
        ))}
        {[170, 190].map((y) => (
          <line key={y} x1="62" y1={y} x2="178" y2={y} />
        ))}
      </g>
      <path d={BLANKET} fill="none" {...LINE} />
    </g>
  )
}

const PicnicBasket: Draw = () => (
  <g>
    <path d="M180 204 C180 188 210 188 210 204" fill="none" stroke={P.outline} strokeWidth="4.5" strokeLinecap="round" />
    <path d="M180 204 C180 188 210 188 210 204" fill="none" stroke={T.peach} strokeWidth="2.5" strokeLinecap="round" />
    <path d="M184 201 L192 193 L201 201 Z" fill={T.primaryContainer} {...LINE} />
    <path d="M172 206 L218 206 L212 228 L178 228 Z" fill={T.peach} {...LINE} />
    <g stroke={P.outline} strokeWidth="0.8">
      <line x1="175" y1="214" x2="215" y2="214" />
      <line x1="177" y1="221" x2="213" y2="221" />
      <line x1="186" y1="207" x2="187" y2="227" />
      <line x1="195" y1="207" x2="195" y2="227" />
      <line x1="204" y1="207" x2="203" y2="227" />
    </g>
    <rect x="170" y="201" width="50" height="6" rx="2" fill={T.peach} {...LINE} />
  </g>
)

// ---------------------------------------------------------------------------------------------
// Backgrounds (full 0..240 square)
// ---------------------------------------------------------------------------------------------

function Tulip({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y - 22} stroke={T.tertiaryContainer} strokeWidth="2" strokeLinecap="round" />
      <path d={`M${x} ${y - 4} Q${x + 7} ${y - 8} ${x + 8} ${y - 14} Q${x + 1} ${y - 11} ${x} ${y - 6} Z`} fill={T.tertiaryContainer} />
      <path
        d={`M${x - 6} ${y - 26} L${x - 6} ${y - 33} L${x - 3} ${y - 30} L${x} ${y - 35} L${x + 3} ${y - 30} L${x + 6} ${y - 33} L${x + 6} ${y - 26} Q${x} ${y - 19} ${x - 6} ${y - 26} Z`}
        fill={color}
        stroke={P.outline}
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </g>
  )
}

const Garden: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:garden')}-sky`} top={T.mist} bottom={T.cream} />
    <circle cx="200" cy="44" r="16" fill={T.peach} opacity="0.8" />
    <Cloud cx={60} cy={52} s={0.7} />
    <path d="M0 178 Q120 156 240 178 L240 240 L0 240 Z" fill={T.sage} />
    <path d="M0 206 Q120 192 240 206 L240 240 L0 240 Z" fill={T.tertiaryContainer} opacity="0.5" />
    <Tulip x={24} y={204} color={T.primaryContainer} />
    <Tulip x={44} y={212} color={T.peach} />
    <Tulip x={196} y={212} color={T.lavender} />
    <Tulip x={216} y={204} color={T.primaryContainer} />
  </g>
)

const Clouds: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:clouds')}-sky`} top={T.mist} bottom={T.blush} />
    <Cloud cx={54} cy={52} s={1} />
    <Cloud cx={184} cy={38} s={0.8} />
    <Cloud cx={196} cy={128} s={1.1} />
    <Cloud cx={40} cy={150} s={0.9} />
    <Cloud cx={120} cy={214} s={1.2} />
  </g>
)

const NIGHT_STARS: [number, number, number][] = [
  [30, 30, 4],
  [70, 58, 3],
  [112, 24, 3.5],
  [140, 70, 2.5],
  [222, 96, 3],
  [26, 110, 3],
  [60, 150, 2.5],
  [210, 150, 3.5],
  [150, 36, 2.5],
  [96, 92, 2],
]

const NightSky: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:night sky')}-sky`} top={T.inverseSurface} bottom={T.primary} />
    <circle cx="184" cy="52" r="26" fill={T.cream} opacity="0.12" />
    <path d="M186 34 C176.06 34 168 42.06 168 52 C168 61.94 176.06 70 186 70 C176 62 176 42 186 34 Z" fill={T.cream} />
    <g fill={T.cream}>
      {NIGHT_STARS.map(([x, y, s]) => (
        <path key={`${x}-${y}`} d={sparkle(x, y, s)} />
      ))}
    </g>
    <g fill={T.cream} opacity="0.7">
      <circle cx="48" cy="84" r="1" />
      <circle cx="170" cy="110" r="1" />
      <circle cx="200" cy="20" r="1" />
      <circle cx="16" cy="70" r="1" />
      <circle cx="130" cy="120" r="1" />
    </g>
    <path d="M0 204 Q60 184 120 200 Q180 216 240 196 L240 240 L0 240 Z" fill={T.primary} opacity="0.55" />
  </g>
)

const FALLING_PETALS: [number, number][] = [
  [150, 96],
  [60, 120],
  [196, 140],
  [30, 180],
  [212, 196],
  [176, 30],
]

const BlossomBg: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:blossom')}-sky`} top={T.blush} bottom={T.cream} />
    <g fill="none" stroke={T.inverseSurface} strokeLinecap="round" opacity="0.55">
      <path d="M2 40 C30 44 52 30 78 38 C96 44 108 36 122 30" strokeWidth="4" />
      <path d="M52 36 Q60 52 70 58" strokeWidth="2.5" />
      <path d="M238 70 C220 72 206 62 190 66" strokeWidth="3.5" />
    </g>
    <Blossom cx={24} cy={46} r={4} d={4.6} petal={T.secondaryContainer} center={T.peach} />
    <Blossom cx={44} cy={40} r={4} d={4.6} petal={T.primaryContainer} center={T.cream} />
    <Blossom cx={78} cy={38} r={4} d={4.6} petal={T.secondaryContainer} center={T.peach} />
    <Blossom cx={112} cy={34} r={4} d={4.6} petal={T.primaryContainer} center={T.cream} />
    <Blossom cx={70} cy={58} r={4} d={4.6} petal={T.primaryContainer} center={T.cream} />
    <Blossom cx={206} cy={64} r={4} d={4.6} petal={T.secondaryContainer} center={T.peach} />
    <Blossom cx={224} cy={72} r={4} d={4.6} petal={T.primaryContainer} center={T.cream} />
    <g fill={T.primaryContainer} opacity="0.8">
      {FALLING_PETALS.map(([cx, cy]) => (
        <ellipse key={`${cx}-${cy}`} cx={cx} cy={cy} rx="3" ry="2" />
      ))}
    </g>
    <path d="M0 206 Q120 194 240 206 L240 240 L0 240 Z" fill={T.sage} />
  </g>
)

const Beach: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:beach')}-sky`} top={T.lavender} bottom={T.blush} />
    <circle cx="174" cy="128" r="24" fill={T.peach} />
    <Cloud cx={56} cy={56} s={0.8} />
    <rect x="0" y="136" width="240" height="54" fill={T.mist} />
    <rect x="0" y="136" width="240" height="10" fill={T.lavender} opacity="0.6" />
    <g fill="none" stroke={T.cream} strokeWidth="2" strokeLinecap="round">
      <path d="M14 158 Q24 152 34 158 Q44 164 54 158" />
      <path d="M150 166 Q160 160 170 166 Q180 172 190 166" />
      <path d="M84 174 Q94 168 104 174" />
      <path d="M196 152 Q206 146 216 152" />
    </g>
    <path d="M0 186 Q80 176 160 184 Q200 188 240 182 L240 240 L0 240 Z" fill={T.peach} />
    <path d="M0 200 Q120 192 240 200 L240 240 L0 240 Z" fill={T.cream} opacity="0.5" />
    <path d="M34 218 L40 208 L46 218 Q40 221 34 218 Z" fill={T.primaryContainer} stroke={P.outline} strokeWidth="0.8" strokeLinejoin="round" />
    <polygon points={starPoints(204, 218, 7, 3)} fill={T.primaryContainer} stroke={P.outline} strokeWidth="0.8" strokeLinejoin="round" />
  </g>
)

const Moonlight: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:moonlight')}-sky`} top={T.inverseSurface} bottom={T.lavender} />
    <circle cx="120" cy="64" r="54" fill={T.cream} opacity="0.08" />
    <circle cx="120" cy="64" r="42" fill={T.cream} opacity="0.15" />
    <circle cx="120" cy="64" r="30" fill={T.cream} />
    <g fill={T.peach} opacity="0.35">
      <circle cx="110" cy="56" r="5" />
      <circle cx="130" cy="72" r="4" />
      <circle cx="128" cy="50" r="2.5" />
    </g>
    <g fill={T.cream}>
      <path d={sparkle(28, 36, 3)} />
      <path d={sparkle(204, 30, 3.5)} />
      <path d={sparkle(214, 108, 2.5)} />
      <path d={sparkle(36, 104, 2.5)} />
    </g>
    <g fill={T.lavender} opacity="0.45">
      <ellipse cx="50" cy="150" rx="40" ry="10" />
      <ellipse cx="190" cy="170" rx="44" ry="10" />
    </g>
    <rect x="0" y="196" width="240" height="44" fill={T.primary} opacity="0.5" />
    <g stroke={T.cream} strokeLinecap="round" strokeWidth="2" opacity="0.6">
      <line x1="105" y1="206" x2="135" y2="206" />
      <line x1="110" y1="214" x2="130" y2="214" />
      <line x1="114" y1="222" x2="126" y2="222" />
    </g>
  </g>
)

const RAINBOW_BANDS: [number, string][] = [
  [92, T.primaryContainer],
  [82, T.peach],
  [72, T.sage],
  [62, T.lavender],
  [52, T.secondaryContainer],
]

const Rainbow: Draw = ({ idPrefix }) => (
  <g>
    <Sky id={`${idPrefix}-${slug('background:rainbow')}-sky`} top={T.mist} bottom={T.cream} />
    <g fill="none" strokeWidth="10">
      {RAINBOW_BANDS.map(([r, color]) => (
        <path key={r} d={semicircle(120, 182, r)} stroke={color} />
      ))}
    </g>
    <path d="M0 200 Q120 190 240 200 L240 240 L0 240 Z" fill={T.sage} />
    <Cloud cx={28} cy={184} s={0.8} />
    <Cloud cx={212} cy={184} s={0.8} />
  </g>
)

const PICNIC_BLANKET = 'M34 178 L206 178 L236 236 L4 236 Z'

const Picnic: Draw = ({ idPrefix }) => {
  const id = `${idPrefix}-${slug('background:picnic')}`
  return (
    <g>
      <Sky id={`${id}-sky`} top={T.mist} bottom={T.cream} />
      <Cloud cx={196} cy={42} s={0.8} />
      <path d="M0 150 Q120 138 240 150 L240 240 L0 240 Z" fill={T.sage} />
      <Blossom cx={20} cy={160} r={2} d={2.4} sw={0.6} petal={T.cream} center={T.peach} />
      <Blossom cx={220} cy={162} r={2} d={2.4} sw={0.6} petal={T.primaryContainer} center={T.cream} />
      <Blossom cx={58} cy={152} r={2} d={2.4} sw={0.6} petal={T.lavender} center={T.cream} />
      <defs>
        <clipPath id={`${id}-clip`}>
          <path d={PICNIC_BLANKET} />
        </clipPath>
      </defs>
      <path d={PICNIC_BLANKET} fill={T.cream} />
      <g clipPath={`url(#${id}-clip)`} fill={T.primaryContainer} opacity="0.45">
        {Array.from({ length: 12 }, (_, i) => (
          <rect key={`v${i}`} x={4 + i * 20} y="178" width="10" height="58" />
        ))}
        {[182, 198, 214, 228].map((y) => (
          <rect key={`h${y}`} x="0" y={y} width="240" height="8" />
        ))}
      </g>
      <path d={PICNIC_BLANKET} fill="none" stroke={P.outline} strokeWidth="1.2" strokeLinejoin="round" />
    </g>
  )
}

// ---------------------------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------------------------

const FULL: ItemBounds = BACKGROUND_AREA
const FULL_SWATCH = '0 0 240 240'

function def(id: ItemId, group: ItemLayerGroup, bounds: ItemBounds, swatchViewBox: string, Draw: Draw): [ItemId, ItemLayerDef] {
  const Layer = ({ idPrefix }: { idPrefix: string }) => (
    <g data-item={id}>
      <Draw idPrefix={idPrefix} />
    </g>
  )
  return [id, { bounds, swatchViewBox, group, Layer }]
}

/** Every non-`none` catalog item. Bounds include stroke widths. */
export const ITEM_LAYERS: Record<ItemId, ItemLayerDef> = Object.fromEntries([
  def('outfit:bow', 'outfit', { x: 102, y: 164, w: 36, h: 28 }, '96 152 48 48', NeckBow),
  // Drawn with the hat group: in the outfit group the head would hide a crown on its top edge.
  def('outfit:flower crown', 'hat', { x: 64, y: 52, w: 112, h: 24 }, '56 28 128 72', FlowerCrown),
  def('outfit:hoodie', 'outfit', GARMENT_BOUNDS, GARMENT_SWATCH, Hoodie),
  def('outfit:raincoat', 'outfit', GARMENT_BOUNDS, GARMENT_SWATCH, Raincoat),
  def('outfit:cozy pajamas', 'outfit', GARMENT_BOUNDS, GARMENT_SWATCH, CozyPajamas),
  def('outfit:star sweater', 'outfit', GARMENT_BOUNDS, GARMENT_SWATCH, StarSweater),

  def('bow:pink ribbon', 'bow', BOW_BOUNDS, BOW_SWATCH, PinkRibbon),
  def('bow:polka dot bow', 'bow', BOW_BOUNDS, BOW_SWATCH, PolkaDotBow),
  def('bow:daisy bow', 'bow', BOW_BOUNDS, BOW_SWATCH, DaisyBow),

  def('hat:party hat', 'hat', { x: 96, y: 20, w: 48, h: 60 }, '72 16 96 96', PartyHat),
  def('hat:sleep cap', 'hat', { x: 70, y: 24, w: 106, h: 54 }, '60 16 124 104', SleepCap),
  def('hat:sun hat', 'hat', { x: 52, y: 44, w: 136, h: 42 }, '48 20 144 100', SunHat),
  def('hat:chef hat', 'hat', { x: 84, y: 20, w: 72, h: 56 }, '72 16 96 96', ChefHat),

  def('accessory:glasses', 'accessory-face', { x: 64, y: 100, w: 112, h: 24 }, '60 64 120 96', Glasses),
  def('accessory:scarf', 'accessory-body', { x: 72, y: 148, w: 96, h: 36 }, '68 136 104 56', Scarf),
  def('accessory:heart badge', 'accessory-body', { x: 142, y: 182, w: 20, h: 20 }, '138 178 28 28', HeartBadge),
  def('accessory:water bottle', 'accessory-body', { x: 186, y: 166, w: 28, h: 60 }, '168 164 64 64', WaterBottle),
  def('accessory:cozy blanket', 'accessory-body', { x: 60, y: 144, w: 120, h: 72 }, '56 140 128 80', CozyBlanket),
  def('accessory:picnic basket', 'accessory-body', { x: 168, y: 184, w: 54, h: 46 }, '164 178 62 56', PicnicBasket),

  def('background:garden', 'background', FULL, FULL_SWATCH, Garden),
  def('background:clouds', 'background', FULL, FULL_SWATCH, Clouds),
  def('background:night sky', 'background', FULL, FULL_SWATCH, NightSky),
  def('background:blossom', 'background', FULL, FULL_SWATCH, BlossomBg),
  def('background:beach', 'background', FULL, FULL_SWATCH, Beach),
  def('background:moonlight', 'background', FULL, FULL_SWATCH, Moonlight),
  def('background:rainbow', 'background', FULL, FULL_SWATCH, Rainbow),
  def('background:picnic', 'background', FULL, FULL_SWATCH, Picnic),
]) as Record<ItemId, ItemLayerDef>

/** Layer definition for an Item_Id, or undefined for `none` items and unknown ids. */
export function itemLayer(id: string): ItemLayerDef | undefined {
  return Object.prototype.hasOwnProperty.call(ITEM_LAYERS, id) ? ITEM_LAYERS[id as ItemId] : undefined
}

const HEAD_GROUPS: readonly ItemLayerGroup[] = ['hat', 'bow', 'accessory-face']

/**
 * 48×48 preview of one item (9.4). Head items (hats, bows, face accessories) sit on a faint head
 * outline; `none` items (and unknown ids) show a circle with a diagonal line. Decorative: the item
 * label is rendered next to it.
 */
export function ItemSwatch({ id, className }: { id: string; className?: string }) {
  const idPrefix = `${toIdPrefix(useId())}-sw`
  const layer = itemLayer(id)
  if (!layer) {
    return (
      <svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true" focusable="false" className={className} data-swatch="none">
        <circle cx="24" cy="24" r="15" fill="none" stroke={P.outline} strokeWidth="3" />
        <line x1="13.4" y1="34.6" x2="34.6" y2="13.4" stroke={P.outline} strokeWidth="3" strokeLinecap="round" />
      </svg>
    )
  }
  const { Layer } = layer
  return (
    <svg viewBox={layer.swatchViewBox} width="48" height="48" aria-hidden="true" focusable="false" className={className} data-swatch={id}>
      {HEAD_GROUPS.includes(layer.group) && (
        <ellipse cx="120" cy="112" rx="64" ry="56" fill="none" stroke={P.outline} strokeWidth="1.5" strokeOpacity="0.4" data-swatch-head="" />
      )}
      <Layer idPrefix={idPrefix} />
    </svg>
  )
}
