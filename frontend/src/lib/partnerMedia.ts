/**
 * Helpers for photos, audio clips and background themes in partner messages. Pure and
 * device-only: nothing here stores or logs file content.
 */
import { ApiError } from './api'

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
export const MAX_PHOTO_SIDE = 1600
export const JPEG_QUALITY = 0.85
export const CLIP_MAX_SEC = 180

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** "m:ss" for a clip length or a timer. */
export function clipTime(sec: number): string {
  const t = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

/** A recorded length as the whole seconds the server accepts (1-180). */
export const clampClipSeconds = (sec: number): number => Math.min(CLIP_MAX_SEC, Math.max(1, Math.round(sec)))

interface Decoded {
  width: number
  height: number
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
  close: () => void
}

async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file)
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      close: () => bitmap.close?.(),
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('decode'))
      el.src = url
    })
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => undefined,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

const toJpeg = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))

/**
 * Shrinks a photo in the browser to at most 1600 px on the long side as a JPEG (quality 0.85).
 * A photo that is already small and in an accepted format is returned unchanged.
 */
export async function preparePhoto(file: File): Promise<{ blob: Blob; name: string }> {
  const accepted = PHOTO_TYPES.includes(file.type)
  let decoded: Decoded
  try {
    decoded = await decode(file)
  } catch {
    if (accepted) return { blob: file, name: file.name || 'photo' }
    throw new Error('That photo could not be read. Please try another one.')
  }
  try {
    const long = Math.max(decoded.width, decoded.height)
    if (accepted && long > 0 && long <= MAX_PHOTO_SIDE) return { blob: file, name: file.name || 'photo' }
    const scale = long > MAX_PHOTO_SIDE ? MAX_PHOTO_SIDE / long : 1
    const w = Math.max(1, Math.round(decoded.width * scale))
    const h = Math.max(1, Math.round(decoded.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    decoded.draw(ctx, w, h)
    const out = await toJpeg(canvas)
    if (!out) throw new Error('encode')
    const base = (file.name || 'photo').replace(/\.[^.]*$/, '') || 'photo'
    return { blob: out, name: `${base}.jpg` }
  } catch {
    if (accepted) return { blob: file, name: file.name || 'photo' }
    throw new Error('That photo could not be prepared. Please try another one.')
  } finally {
    decoded.close()
  }
}

/** Friendly text for a failed upload or send. The draft is always kept by the caller. */
export function mediaErrorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.code === 'too_large') return 'That file is too large. The limit is 5 MB.'
    if (e.code === 'unsupported_type') return 'That type of file is not allowed. Use a JPG, PNG or WebP photo.'
    if (e.code === 'quota_exceeded') return 'Your file storage is full. Remove some files and try again.'
    if (e.status === 413) return 'That file is too large. The limit is 5 MB.'
    if (e.status === 415) return 'That type of file is not allowed.'
    if (e.status === 0) return e.message
    return e.message || fallback
  }
  return e instanceof Error && e.message ? e.message : fallback
}

/* ---------------------------------- themes ---------------------------------- */

export interface ThemeDef {
  id: string
  label: string
  /** Solid colour behind the pattern. Message bubbles are opaque, so text contrast does not depend on it. */
  base: string
  /** Second gradient colour. */
  accent: string
  /** Inline SVG markup for one 48 px tile, or '' for none. */
  tile: string
}

const tile = (shapes: string, fill: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="${fill}" fill-opacity="0.45">${shapes}</svg>`

const BUNNY = '<ellipse cx="18" cy="9" rx="3" ry="8"/><ellipse cx="30" cy="9" rx="3" ry="8"/><circle cx="24" cy="26" r="11"/>'
const HEART = '<path d="M24 38 C8 26 10 12 19 12 C22 12 24 15 24 17 C24 15 26 12 29 12 C38 12 40 26 24 38Z"/>'
const FLOWER =
  '<circle cx="24" cy="14" r="6"/><circle cx="24" cy="34" r="6"/><circle cx="14" cy="24" r="6"/><circle cx="34" cy="24" r="6"/><circle cx="24" cy="24" r="4"/>'
const STAR = '<path d="M24 6 L28.5 18 L41 18.5 L31 26.5 L34.5 39 L24 31.5 L13.5 39 L17 26.5 L7 18.5 L19.5 18Z"/>'
const CLOUD = '<circle cx="16" cy="28" r="9"/><circle cx="27" cy="22" r="11"/><circle cx="36" cy="30" r="8"/><rect x="10" y="28" width="32" height="10" rx="5"/>'
const STRAWBERRY =
  '<path d="M24 40 C10 32 10 18 14 16 C20 20 28 20 34 16 C38 18 38 32 24 40Z"/><path d="M18 14 L24 8 L30 14 L24 16Z" fill-opacity="0.9"/>'

export const THEMES: readonly ThemeDef[] = [
  { id: 'blush', label: 'Blush', base: '#ffeff8', accent: '#fee8f6', tile: '' },
  { id: 'bunny', label: 'Bunny', base: '#fff3f8', accent: '#f9e2f1', tile: tile(BUNNY, '#d9a0bb') },
  { id: 'hearts', label: 'Hearts', base: '#ffe6f0', accent: '#fdd2e3', tile: tile(HEART, '#e58aae') },
  { id: 'flowers', label: 'Flowers', base: '#fff6e8', accent: '#ffe9d6', tile: tile(FLOWER, '#e9b27a') },
  { id: 'stars', label: 'Stars', base: '#ece8ff', accent: '#dcd4fb', tile: tile(STAR, '#a79be0') },
  { id: 'clouds', label: 'Clouds', base: '#e6f3ff', accent: '#d3e8fb', tile: tile(CLOUD, '#9cc3e8') },
  { id: 'strawberry', label: 'Strawberry', base: '#ffe9ea', accent: '#ffd5d8', tile: tile(STRAWBERRY, '#e8828c') },
  { id: 'mint', label: 'Mint', base: '#e8f8ef', accent: '#d3f0e0', tile: tile(FLOWER.replace(/r="6"/g, 'r="5"'), '#86cba4') },
]

export const DEFAULT_THEME = 'blush'

export const themeById = (id: string | null | undefined): ThemeDef => THEMES.find((t) => t.id === id) ?? THEMES[0]

/** CSS for the message area background: a soft gradient with an optional inline SVG pattern. */
export function themeStyle(t: ThemeDef): { backgroundColor: string; backgroundImage: string } {
  const gradient = `linear-gradient(160deg, ${t.base}, ${t.accent})`
  const image = t.tile ? `url("data:image/svg+xml,${encodeURIComponent(t.tile)}"), ${gradient}` : gradient
  return { backgroundColor: t.base, backgroundImage: image }
}

/** Classes of the opaque message bubbles. Their colours do not depend on the theme behind them. */
export const BUBBLE_MINE = 'bg-primary-container text-on-primary-container'
export const BUBBLE_THEIRS = 'bg-surface-container-lowest text-on-surface'
