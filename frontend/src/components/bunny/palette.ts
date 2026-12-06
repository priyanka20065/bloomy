/**
 * Colors for the SVG bunny (Requirement 1.2, 1.3, 1.8).
 *
 * BUNNY_PALETTE values were checked against src/assets/bunny.webp: each
 * fur, ear, cheek, nose, paw, eye, brow, mouth and outline color matches
 * pixels in the raster within 3 RGB units. `tongue` has no counterpart in the
 * raster (no pixels within 10 RGB units) and is kept as the design's pink.
 * Outlines are a warm tan and never black.
 */
export const BUNNY_PALETTE = {
  furCream: '#FBF1E6', // cream-white highlight (head, ear backs)
  furBase: '#F4E3D3', // main fur
  furShade: '#E9CFBE', // soft shading under head, limbs
  furPink: '#F6D2D6', // light pink fur (belly, foot pads ring)
  innerEar: '#F5A190', // pink-coral inner ear
  innerEarLight: '#F9C2B5',
  cheek: '#F4A3AC', // blush, drawn at opacity 0.55–0.85 by pose
  nose: '#EE9EA8',
  pawPad: '#F2A6AE',
  eye: '#2B1A1A',
  eyeIris: '#4A2C26',
  eyeShine: '#FFFFFF',
  brow: '#E7B4AE',
  mouth: '#8A5A55',
  tongue: '#F48FB1',
  outline: '#D9B8A6', // 1.5-unit strokes; never black
} as const

export type BunnyPaletteKey = keyof typeof BUNNY_PALETTE

/** Hex values of the Tailwind tokens (tailwind.config.js) that item layers may use. */
export const ITEM_TOKENS = {
  primaryContainer: '#efb9cf',
  secondaryContainer: '#f6d6f2',
  tertiaryContainer: '#becbbb',
  sage: '#DCE9D8',
  mist: '#E6F0FA',
  blush: '#F8DDE8',
  peach: '#FADCCB',
  lavender: '#E8DFF8',
  cream: '#FFF9F0',
  inverseSurface: '#3a2c37',
  primary: '#7c5265',
} as const

export type ItemTokenKey = keyof typeof ITEM_TOKENS
