/** Photo prep for the food scanner: size math is pure, the canvas part is a thin wrapper around it. */
export const MAX_EDGE = 1280
export const JPEG_QUALITY = 0.8
/** Upload limit enforced by the server (6 MB). The resized JPEG is normally far below it. */
export const MAX_UPLOAD_BYTES = 6 * 1024 * 1024
/** What the person may pick. The original can be bigger than the upload because it is shrunk first. */
export const MAX_PICK_BYTES = 30 * 1024 * 1024
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

/** Output size: fits inside `max` on the longer edge, keeps the aspect ratio, never upscales. */
export function fitWithin(width: number, height: number, max: number = MAX_EDGE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 1, height: 1 }
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Returns a friendly message when the file cannot be used, otherwise null. */
export function checkImageFile(file: { type: string; size: number }): string | null {
  if (!(ACCEPTED_TYPES as readonly string[]).includes(file.type)) return 'Please choose a JPEG, PNG or WebP photo.'
  if (file.size <= 0) return 'That photo looks empty. Please try another one.'
  if (file.size > MAX_PICK_BYTES) return 'That photo is too large. Please choose one under 30 MB.'
  return null
}

/** Decodes the file, draws it at most MAX_EDGE px wide or high and returns a JPEG. Rejects when the browser cannot decode it. */
export async function resizeImage(file: Blob, max: number = MAX_EDGE, quality: number = JPEG_QUALITY): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, max)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available')
    // JPEG has no alpha: paint white first so transparent PNGs do not turn black.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('Could not prepare the photo')
    return blob
  } finally {
    bitmap.close()
  }
}