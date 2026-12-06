/**
 * Static checks on the PWA manifest, the app icons, and `index.html` (Requirements 17.1, 17.2, 17.3, 17.4, 25.4).
 * The project has no `@types/node`, so the files are read through Vite imports: `?raw` for text, and `?inline`
 * (a base64 data URL) for each PNG. A successful PNG import also proves the file exists in `public/`.
 */
import manifestText from '../../public/manifest.webmanifest?raw'
import indexHtml from '../../index.html?raw'
import icon192 from '../../public/icons/icon-192.png?inline'
import icon512 from '../../public/icons/icon-512.png?inline'
import icon512Maskable from '../../public/icons/icon-512-maskable.png?inline'

interface ManifestIcon {
  src: string
  sizes: string
  type: string
  purpose: string
}

interface Manifest {
  name: string
  short_name: string
  start_url: string
  scope: string
  display: string
  theme_color: string
  background_color: string
  icons: ManifestIcon[]
}

const manifest = JSON.parse(manifestText) as Manifest
const doc = new DOMParser().parseFromString(indexHtml, 'text/html')

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Decodes the base64 payload of a `data:` URL into bytes. */
function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  const binary = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

/** Returns the PNG signature bytes and the IHDR width and height (the first chunk, right after the signature). */
function pngInfo(dataUrl: string) {
  const bytes = dataUrlBytes(dataUrl)
  const chunkType = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
  return {
    signature: Array.from(bytes.slice(0, 8)),
    chunkType,
    width: readUint32(bytes, 16),
    height: readUint32(bytes, 20),
  }
}

function metaContent(name: string): string | null {
  return doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null
}

function linkHref(rel: string): string | null {
  return doc.querySelector(`link[rel="${rel}"]`)?.getAttribute('href') ?? null
}

describe('manifest.webmanifest', () => {
  it('names the app and opens standalone at the root scope', () => {
    expect(manifest.name).toBe('Bloomly')
    expect(manifest.short_name).toBe('Bloomly')
    expect(manifest.start_url).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(manifest.display).toBe('standalone')
  })

  it('uses the theme color and a background color matching the index.html theme-color meta', () => {
    expect(manifest.theme_color).toBe('#fff7f9')
    expect(metaContent('theme-color')).toBe('#fff7f9')
    expect(manifest.background_color).toBe(metaContent('theme-color'))
  })

  it('lists the 192 and 512 icons as purpose any and the maskable 512 icon as purpose maskable', () => {
    const bySrc = new Map(manifest.icons.map((icon) => [icon.src, icon]))
    expect(bySrc.get('/icons/icon-192.png')).toEqual({
      src: '/icons/icon-192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    })
    expect(bySrc.get('/icons/icon-512.png')).toEqual({
      src: '/icons/icon-512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    })
    expect(bySrc.get('/icons/icon-512-maskable.png')).toEqual({
      src: '/icons/icon-512-maskable.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    })
  })
})

describe('app icons', () => {
  it.each([
    ['icon-192.png', icon192, 192],
    ['icon-512.png', icon512, 512],
    ['icon-512-maskable.png', icon512Maskable, 512],
  ])('%s is a PNG whose IHDR matches its declared size', (_name, dataUrl, size) => {
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    const info = pngInfo(dataUrl)
    expect(info.signature).toEqual(PNG_SIGNATURE)
    expect(info.chunkType).toBe('IHDR')
    expect(info.width).toBe(size)
    expect(info.height).toBe(size)
  })
})

describe('index.html', () => {
  it('links the manifest, favicon, and apple touch icon to files in public/', () => {
    expect(linkHref('manifest')).toBe('/manifest.webmanifest')
    expect(linkHref('icon')).toBe('/icons/icon-192.png')
    expect(linkHref('apple-touch-icon')).toBe('/icons/icon-192.png')
    // The icon path is listed in the manifest, whose files are imported above, so it exists in public/.
    expect(manifest.icons.map((icon) => icon.src)).toContain(linkHref('icon'))
  })

  it('sends no referrer', () => {
    expect(metaContent('referrer')).toBe('no-referrer')
  })
})
