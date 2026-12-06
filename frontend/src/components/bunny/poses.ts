import type { BunnyState } from '../../lib/bunny/states'

export type EyePose = 'round' | 'arc' | 'sparkle' | 'soft' | 'lookUp'
export type MouthPose =
  | 'smile'
  | 'grin'
  | 'open'
  | 'smallO'
  | 'frown'
  | 'flat'
  | 'talk'
  | 'chew'
  | 'soft'
export type EarPose = 'up' | 'floppy' | 'perked' | 'droop' | 'tilt' | 'relaxed'
export type PawPose = 'rest' | 'hold' | 'raised' | 'cheer' | 'wave' | 'chin' | 'hug' | 'fist'
export type PropKind =
  | 'none'
  | 'tear'
  | 'sparkles'
  | 'zzz'
  | 'star'
  | 'question'
  | 'speech'
  | 'thought'
  | 'cup'
  | 'food'
  | 'heartCup'
  | 'confetti'

export const EYE_POSES: readonly EyePose[] = ['round', 'arc', 'sparkle', 'soft', 'lookUp']
export const MOUTH_POSES: readonly MouthPose[] = [
  'smile',
  'grin',
  'open',
  'smallO',
  'frown',
  'flat',
  'talk',
  'chew',
  'soft',
]
export const PROP_KINDS: readonly Exclude<PropKind, 'none'>[] = [
  'tear',
  'sparkles',
  'zzz',
  'star',
  'question',
  'speech',
  'thought',
  'cup',
  'food',
  'heartCup',
  'confetti',
]

export interface Pose {
  eyes: EyePose
  /** Pose eyelid scaleY: 0 (open) .. 1 (closed). */
  lid: number
  mouth: MouthPose
  ears: EarPose
  paws: PawPose
  /** Cheek blush opacity. */
  cheek: number
  prop: PropKind
}

/** One row per Bunny_State; every `(eyes, lid, mouth, ears, paws)` tuple is distinct (2.2). */
export const POSES: Record<BunnyState, Pose> = {
  happy: { eyes: 'round', lid: 0, mouth: 'smile', ears: 'floppy', paws: 'rest', cheek: 0.6, prop: 'none' },
  sad: { eyes: 'round', lid: 0.3, mouth: 'frown', ears: 'droop', paws: 'rest', cheek: 0.4, prop: 'tear' },
  excited: { eyes: 'sparkle', lid: 0, mouth: 'open', ears: 'perked', paws: 'cheer', cheek: 0.85, prop: 'sparkles' },
  // 2.6: half-closed lids and drooping ears.
  sleepy: { eyes: 'round', lid: 0.55, mouth: 'smallO', ears: 'droop', paws: 'rest', cheek: 0.5, prop: 'zzz' },
  motivational: { eyes: 'arc', lid: 0, mouth: 'grin', ears: 'perked', paws: 'fist', cheek: 0.7, prop: 'star' },
  curious: { eyes: 'round', lid: 0, mouth: 'smallO', ears: 'tilt', paws: 'chin', cheek: 0.6, prop: 'question' },
  talking: { eyes: 'round', lid: 0, mouth: 'talk', ears: 'up', paws: 'wave', cheek: 0.6, prop: 'speech' },
  thinking: { eyes: 'lookUp', lid: 0.15, mouth: 'flat', ears: 'tilt', paws: 'chin', cheek: 0.5, prop: 'thought' },
  // 2.3: water cup held in the paws.
  drinking: { eyes: 'arc', lid: 0, mouth: 'smallO', ears: 'up', paws: 'hold', cheek: 0.7, prop: 'cup' },
  // 2.4: strawberry held in the paws.
  eating: { eyes: 'arc', lid: 0, mouth: 'chew', ears: 'up', paws: 'hold', cheek: 0.7, prop: 'food' },
  // 2.5: soft, caring expression hugging a heart-marked warm cup.
  periodSupport: { eyes: 'soft', lid: 0.25, mouth: 'soft', ears: 'relaxed', paws: 'hug', cheek: 0.8, prop: 'heartCup' },
  // 2.7: raised paws and confetti.
  celebrating: { eyes: 'arc', lid: 0, mouth: 'open', ears: 'perked', paws: 'raised', cheek: 0.85, prop: 'confetti' },
}

export interface SideTransforms {
  left: string
  right: string
}

/**
 * CSS transforms for the outer `.bn-pose` ear groups (origin `50% 100%`, fill-box).
 * Only translate, rotate and scale are used (3.9).
 */
export const EAR_TRANSFORMS: Record<EarPose, SideTransforms> = {
  up: { left: 'rotate(-4deg)', right: 'rotate(4deg)' },
  floppy: { left: 'rotate(-4deg)', right: 'rotate(38deg)' },
  perked: { left: 'translateY(-3px) rotate(-8deg)', right: 'translateY(-3px) rotate(8deg)' },
  droop: { left: 'translateY(6px) rotate(-50deg)', right: 'translateY(6px) rotate(55deg)' },
  tilt: { left: 'rotate(-4deg)', right: 'rotate(28deg)' },
  relaxed: { left: 'rotate(-18deg)', right: 'rotate(22deg)' },
}

/**
 * CSS transforms for the `.bn-pose` paw groups (origin `50% 0`, fill-box).
 * Only translate, rotate and scale are used (3.9).
 */
export const PAW_TRANSFORMS: Record<PawPose, SideTransforms> = {
  rest: { left: 'none', right: 'none' },
  hold: { left: 'translate(10px,-4px) rotate(-20deg)', right: 'translate(-10px,-4px) rotate(20deg)' },
  raised: { left: 'translate(-8px,-40px) rotate(-150deg)', right: 'translate(8px,-40px) rotate(150deg)' },
  cheer: { left: 'translate(-4px,-24px) rotate(-110deg)', right: 'translate(4px,-24px) rotate(110deg)' },
  wave: { left: 'none', right: 'translate(6px,-34px) rotate(140deg)' },
  chin: { left: 'none', right: 'translate(-14px,-30px) rotate(60deg)' },
  hug: { left: 'translate(14px,-2px) rotate(-30deg)', right: 'translate(-14px,-2px) rotate(30deg)' },
  fist: { left: 'none', right: 'translate(4px,-30px) rotate(150deg)' },
}

/** Pose eyelid transform: scaleY from the pose `lid` value (origin `50% 0`). */
export const lidTransform = (lid: number): string => `scaleY(${Math.min(1, Math.max(0, lid))})`
