/**
 * Photos, audio clips and background themes in partner messages.
 * Validates: partner-media task 2.1
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { PartnerMessages } from '../components/partner/PartnerMessages'
import { BUBBLE_MINE, BUBBLE_THEIRS, THEMES, clampClipSeconds, clipTime, themeStyle } from '../lib/partnerMedia'

/* ---- contrast helpers (same method as phase10-responsive) ---- */
const COLORS: Record<string, string> = Object.fromEntries(
  Array.from(twConfig.matchAll(/['"]?([a-z][\w-]*)['"]?\s*:\s*'(#[0-9a-fA-F]{6})'/g), (m) => [m[1], m[2]]),
)
const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const pairOf = (classes: string) => {
  const parts = classes.split(' ')
  return { bg: parts.find((c) => c.startsWith('bg-'))!.slice(3), text: parts.find((c) => c.startsWith('text-'))!.slice(5) }
}

/* ---- fake server ---- */
interface Call {
  method: string
  path: string
  body: unknown
}
interface Server {
  calls: Call[]
  messages: Record<string, unknown>[]
  uploads: { name: string; type: string; purpose: string }[]
  fail: Record<string, { status: number; body: Record<string, unknown> }>
}

function fakeServer(messages: Record<string, unknown>[] = []): Server {
  const s: Server = { calls: [], messages, uploads: [], fail: {} }
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://localhost').pathname.replace(/^\/api/, '')
      const method = init?.method ?? 'GET'
      const key = `${method} ${path}`
      let body: unknown = null
      if (init?.body instanceof FormData) {
        const file = init.body.get('file') as File
        body = { name: file.name, type: file.type }
        s.uploads.push({ name: file.name, type: file.type, purpose: String(init.body.get('purpose')) })
      } else if (init?.body) body = JSON.parse(String(init.body))
      s.calls.push({ method, path, body })
      const fail = s.fail[key]
      if (fail) {
        delete s.fail[key]
        return json(fail.body, fail.status)
      }
      if (key === 'GET /partner/messages') return json(s.messages)
      if (key === 'POST /partner/messages/read') return json({ marked: 0 })
      if (key === 'POST /files') return json({ id: 'file-1', purpose: 'partner', contentType: (body as { type: string }).type, sizeBytes: 3, originalName: 'x', createdAt: '' }, 201)
      if (key === 'POST /partner/messages') {
        const b = body as { text?: string; attachmentId?: string; durationSec?: number }
        const kind = !b.attachmentId ? 'text' : b.durationSec ? 'audio' : 'photo'
        const m = {
          id: 'm-new',
          mine: true,
          text: b.text ?? '',
          kind,
          attachmentId: b.attachmentId ?? null,
          contentType: null,
          durationSec: b.durationSec ?? null,
          createdAt: '2030-01-01T10:00:30Z',
          readAt: null,
        }
        s.messages.push(m)
        return json(m, 201)
      }
      if (key === 'PUT /partner/theme') return json(body)
      if (method === 'GET' && path.startsWith('/partner/files/')) return new Response('bytes', { status: 200 })
      return json({ error: 'nope' }, 404)
    }),
  )
  return s
}

const photoMessage = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  mine: false,
  text: '',
  kind: 'photo',
  attachmentId: 'ph1',
  contentType: 'image/jpeg',
  durationSec: null,
  createdAt: '2030-01-01T10:00:01Z',
  readAt: null,
  ...over,
})
const audioMessage = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  mine: false,
  text: '',
  kind: 'audio',
  attachmentId: 'au1',
  contentType: 'audio/webm',
  durationSec: 7,
  createdAt: '2030-01-01T10:00:02Z',
  readAt: null,
  ...over,
})

/* ---- browser stubs ---- */
let canvasCalls: { width: number; height: number; type?: string; quality?: number }[]
let bitmap = { width: 4000, height: 3000 }

function stubBrowser() {
  canvasCalls = []
  let n = 0
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ ...bitmap, close: vi.fn() })))
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({ fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: '' })) as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, quality?: number) {
    canvasCalls.push({ width: this.width, height: this.height, type, quality })
    cb(new Blob(['jpg'], { type }))
  })
}

class FakeRecorder {
  static instances: FakeRecorder[] = []
  state = 'inactive'
  mimeType = 'audio/webm;codecs=opus'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  static isTypeSupported = () => true
  constructor() {
    FakeRecorder.instances.push(this)
  }
  start() {
    this.state = 'recording'
    this.ondataavailable?.({ data: new Blob(['a'], { type: 'audio/webm' }) })
  }
  pause() {}
  resume() {}
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) })
    this.onstop?.()
  }
}

function stubRecording(allowed = true) {
  FakeRecorder.instances = []
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  const stream = { getTracks: () => [{ stop: vi.fn() }] }
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: allowed ? vi.fn(async () => stream) : vi.fn(async () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }))) },
  })
}

const pngFile = (name = 'big.png') => new File([new Uint8Array(10)], name, { type: 'image/png' })
const mount = (props: Partial<Parameters<typeof PartnerMessages>[0]> = {}) => {
  render(<PartnerMessages name="Sam" {...props} />)
  return userEvent.setup()
}

beforeEach(() => {
  localStorage.setItem('bloomly.token', 't')
  bitmap = { width: 4000, height: 3000 }
  stubBrowser()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('partner media: photos', () => {
  it('shrinks a large photo to 1600 px JPEG, uploads it as purpose partner and sends it', async () => {
    const server = fakeServer()
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.upload(screen.getByLabelText('Choose a photo from your gallery'), pngFile())
    await screen.findByText('Photo ready to send')
    expect(canvasCalls).toEqual([{ width: 1600, height: 1200, type: 'image/jpeg', quality: 0.85 }])
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('img', { name: 'Photo from you' })).toBeTruthy()
    expect(server.uploads).toEqual([{ name: 'big.jpg', type: 'image/jpeg', purpose: 'partner' }])
    const post = server.calls.find((c) => c.method === 'POST' && c.path === '/partner/messages')!
    expect(post.body).toEqual({ attachmentId: 'file-1' })
    expect(screen.queryByTestId('partner-draft')).toBeNull()
  })

  it('does not resize a photo that is already small', async () => {
    bitmap = { width: 800, height: 600 }
    const server = fakeServer()
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.upload(screen.getByLabelText('Take a photo'), pngFile('small.png'))
    await screen.findByText('Photo ready to send')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(server.uploads).toHaveLength(1))
    expect(canvasCalls).toEqual([])
    expect(server.uploads[0]).toEqual({ name: 'small.png', type: 'image/png', purpose: 'partner' })
  })

  it('sends an optional caption with the photo and uses it as the text alternative', async () => {
    const server = fakeServer()
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.upload(screen.getByLabelText('Choose a photo from your gallery'), pngFile())
    await user.type(await screen.findByLabelText('Caption for Sam (optional)'), 'Look at this')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('img', { name: 'Look at this' })).toBeTruthy()
    const post = server.calls.find((c) => c.method === 'POST' && c.path === '/partner/messages')!
    expect(post.body).toEqual({ text: 'Look at this', attachmentId: 'file-1' })
  })

  it('keeps the draft and caption on an upload error, then sends on retry', async () => {
    const server = fakeServer()
    server.fail['POST /files'] = { status: 413, body: { error: 'File too large', code: 'too_large' } }
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.upload(screen.getByLabelText('Choose a photo from your gallery'), pngFile())
    await user.type(await screen.findByLabelText('Caption for Sam (optional)'), 'hello')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('alert')).textContent).toContain('too large')
    expect(screen.getByTestId('partner-draft')).toBeTruthy()
    expect((screen.getByLabelText('Caption for Sam (optional)') as HTMLTextAreaElement).value).toBe('hello')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByRole('img', { name: 'hello' })
    expect(screen.queryByTestId('partner-draft')).toBeNull()
  })

  it.each([
    [415, 'unsupported_type', 'not allowed'],
    [413, 'quota_exceeded', 'storage is full'],
  ])('explains a %s %s error in plain words', async (status, code, words) => {
    const server = fakeServer()
    server.fail['POST /files'] = { status, body: { error: 'x', code } }
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.upload(screen.getByLabelText('Choose a photo from your gallery'), pngFile())
    await user.click(await screen.findByRole('button', { name: 'Send' }))
    expect((await screen.findByRole('alert')).textContent).toContain(words)
    expect(screen.getByTestId('partner-draft')).toBeTruthy()
  })

  it('does not upload the file again when only the message send failed', async () => {
    const server = fakeServer()
    server.fail['POST /partner/messages'] = { status: 500, body: { error: 'Server trouble' } }
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.upload(screen.getByLabelText('Choose a photo from your gallery'), pngFile())
    await user.click(await screen.findByRole('button', { name: 'Send' }))
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByRole('img', { name: 'Photo from you' })
    expect(server.uploads).toHaveLength(1)
  })

  it('shows a thumbnail that opens a viewer dialog, closes with Escape and returns focus', async () => {
    fakeServer([photoMessage()])
    const user = mount()
    const thumb = await screen.findByRole('button', { name: 'Open photo: Photo from Sam' })
    await user.click(thumb)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('img', { name: 'Photo from Sam' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Close photo' })).toBeTruthy()
    await user.tab()
    expect(dialog.contains(document.activeElement)).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(thumb)
  })

  it('downloads file bytes with the auth header from the partner files route', async () => {
    fakeServer([photoMessage()])
    mount()
    await screen.findByRole('button', { name: /Open photo/ })
    const fetchMock = vi.mocked(fetch)
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/partner/files/ph1'))!
    expect((call[1]!.headers as Record<string, string>).Authorization).toBe('Bearer t')
  })
})

describe('partner media: audio', () => {
  it('records a clip, shows the timer, then uploads and sends it with its length', async () => {
    stubRecording()
    const server = fakeServer()
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.click(screen.getByRole('button', { name: 'Record audio' }))
    expect(await screen.findByRole('timer', { name: 'Recording time' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel recording' })).toBeTruthy()
    now += 7_000
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await screen.findByText('Audio message ready to send')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(server.uploads).toHaveLength(1))
    expect(server.uploads[0].type).toBe('audio/webm')
    expect(server.uploads[0].purpose).toBe('partner')
    const post = server.calls.find((c) => c.method === 'POST' && c.path === '/partner/messages')!
    expect(post.body).toEqual({ attachmentId: 'file-1', durationSec: 7 })
    expect(await screen.findByRole('button', { name: 'Play audio message' })).toBeTruthy()
  })

  it('cancelling a recording sends nothing and removes the recorder', async () => {
    stubRecording()
    const server = fakeServer()
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.click(screen.getByRole('button', { name: 'Record audio' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel recording' }))
    expect(screen.queryByRole('timer')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true)
    expect(server.uploads).toHaveLength(0)
  })

  it('explains a blocked microphone and keeps the text box usable', async () => {
    stubRecording(false)
    fakeServer()
    const user = mount()
    await screen.findByText('No messages yet. Say hello.')
    await user.click(screen.getByRole('button', { name: 'Record audio' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Microphone access was blocked')
    expect(screen.queryByRole('timer')).toBeNull()
  })

  it('labels the player controls and shows the length', async () => {
    fakeServer([audioMessage()])
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    })
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'))
    })
    const user = mount()
    const play = await screen.findByRole('button', { name: 'Play audio message' })
    expect(screen.getByRole('progressbar', { name: 'Playback progress' })).toBeTruthy()
    expect(screen.getByText('0:07')).toBeTruthy()
    await user.click(play)
    await user.click(await screen.findByRole('button', { name: 'Pause audio message' }))
    expect(await screen.findByRole('button', { name: 'Play audio message' })).toBeTruthy()
  })

  it('formats and clamps clip lengths', () => {
    expect(clipTime(7)).toBe('0:07')
    expect(clipTime(180)).toBe('3:00')
    expect(clampClipSeconds(0)).toBe(1)
    expect(clampClipSeconds(500)).toBe(180)
  })
})

describe('partner media: themes', () => {
  it('has the eight themes, applies the saved one and saves a new choice', async () => {
    const server = fakeServer()
    const user = mount({ theme: 'hearts' })
    const log = await screen.findByRole('log', { name: 'Messages with Sam' })
    expect(log.getAttribute('data-theme')).toBe('hearts')
    await user.click(screen.getByText('Background'))
    const group = screen.getByRole('radiogroup', { name: 'Background' })
    expect(within(group).getAllByRole('radio')).toHaveLength(8)
    expect(within(group).getByRole('radio', { name: 'Hearts' }).getAttribute('aria-checked')).toBe('true')
    await user.click(within(group).getByRole('radio', { name: 'Bunny' }))
    await waitFor(() => expect(log.getAttribute('data-theme')).toBe('bunny'))
    expect(log.style.backgroundImage).toContain('svg')
    const put = server.calls.find((c) => c.method === 'PUT' && c.path === '/partner/theme')!
    expect(put.body).toEqual({ theme: 'bunny' })
  })

  it('goes back to the earlier theme when saving fails', async () => {
    const server = fakeServer()
    server.fail['PUT /partner/theme'] = { status: 500, body: { error: 'Could not save' } }
    const user = mount()
    const log = await screen.findByRole('log', { name: 'Messages with Sam' })
    expect(log.getAttribute('data-theme')).toBe('blush')
    await user.click(screen.getByText('Background'))
    await user.click(screen.getByRole('radio', { name: 'Mint' }))
    await waitFor(() => expect(log.getAttribute('data-theme')).toBe('blush'))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save')
  })

  it('draws every theme with a gradient and no external image', () => {
    expect(THEMES.map((t) => t.id)).toEqual(['blush', 'bunny', 'hearts', 'flowers', 'stars', 'clouds', 'strawberry', 'mint'])
    for (const t of THEMES) {
      const css = themeStyle(t).backgroundImage
      expect(css).toContain('linear-gradient')
      expect(css).not.toMatch(/https?:/)
    }
  })

  it('keeps 4.5:1 text contrast in bubbles and on the area on every theme', () => {
    for (const classes of [BUBBLE_MINE, BUBBLE_THEIRS]) {
      const { bg, text } = pairOf(classes)
      expect(ratio(COLORS[text], COLORS[bg]), `${classes}`).toBeGreaterThanOrEqual(4.5)
    }
    for (const t of THEMES) {
      for (const colour of [t.base, t.accent]) {
        expect(ratio(COLORS['on-surface'], colour), `on-surface on ${t.id}`).toBeGreaterThanOrEqual(4.5)
        for (const classes of [BUBBLE_MINE, BUBBLE_THEIRS]) {
          // Bubbles are opaque, so the area colour only needs to differ from the bubble to stay visible.
          expect(colour).not.toBe(COLORS[pairOf(classes).bg])
        }
      }
    }
  })

  it('renders bubbles with the opaque token pairs and no motion classes', async () => {
    fakeServer([{ id: 't1', mine: true, text: 'hi', createdAt: '2030-01-01T10:00:00Z', readAt: null }, { id: 't2', mine: false, text: 'hey', createdAt: '2030-01-01T10:00:05Z', readAt: null }])
    mount({ theme: 'stars' })
    const mine = (await screen.findByText('hi')).parentElement!
    const theirs = screen.getByText('hey').parentElement!
    expect(mine.className).toContain(BUBBLE_MINE)
    expect(theirs.className).toContain(BUBBLE_THEIRS)
    expect(screen.getByRole('log').outerHTML).not.toMatch(/animate-|transition/)
  })
})
