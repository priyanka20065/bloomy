import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiApi } from '../lib/aiApi'
import { ApiError, TOKEN_KEY } from '../lib/api'

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
const fetchMock = vi.fn()

const payload = {
  message: 'How can I sleep better?',
  history: [
    { role: 'user' as const, text: 'Hi' },
    { role: 'assistant' as const, text: 'Hello!' },
  ],
  memories: ['Prefers short answers'],
}

async function caught(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p
  } catch (e) {
    return e as ApiError
  }
  throw new Error('expected rejection')
}

describe('aiApi.chat (4.3)', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
    localStorage.setItem(TOKEN_KEY, 'chat-token')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('posts JSON to /api/ai/chat with the auth header and returns reply and provider', async () => {
    fetchMock.mockResolvedValue(json({ reply: 'Try a steady bedtime.', provider: 'gemini' }))
    const res = await aiApi.chat(payload)
    expect(res).toEqual({ reply: 'Try a steady bedtime.', provider: 'gemini' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/ai/chat')
    expect(init.method).toBe('POST')
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer chat-token')
    expect(headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init.body))).toEqual(payload)
  })

  it('maps 503 ai_disabled to the same ApiError code as the status call', async () => {
    fetchMock.mockImplementation(async () => json({ error: 'AI is off', code: 'ai_disabled' }, 503))
    const chatErr = await caught(aiApi.chat(payload))
    const statusErr = await caught(aiApi.status())
    for (const e of [chatErr, statusErr]) {
      expect(e).toBeInstanceOf(ApiError)
      expect(e.status).toBe(503)
      expect(e.code).toBe('ai_disabled')
    }
  })

  it('maps 429 rate_limited and 502 ai_failed to ApiError codes', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'Slow down', code: 'rate_limited' }, 429))
    const limited = await caught(aiApi.chat(payload))
    expect(limited).toBeInstanceOf(ApiError)
    expect(limited.status).toBe(429)
    expect(limited.code).toBe('rate_limited')

    fetchMock.mockResolvedValueOnce(json({ error: 'Provider failed', code: 'ai_failed' }, 502))
    const failed = await caught(aiApi.chat(payload))
    expect(failed.status).toBe(502)
    expect(failed.code).toBe('ai_failed')
  })
})
