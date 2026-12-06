import { api } from './api'
import type { MealType } from './nutrition'

export interface ScannedItem {
  name: string
  servingLabel: string
  grams: number
  kcal: number
  protein: number
  carbs: number
  fat: number
  fiber: number
  /** 0..1 */
  confidence: number
}
export interface FoodScanResponse {
  provider: string
  items: ScannedItem[]
  notes: string
  estimate: true
}
export interface AiStatus {
  foodScan: boolean
  transcribe: boolean
  chat: boolean
}

export interface TranscribeResponse {
  text: string
  provider: string
}
/** Body of POST /api/ai/chat. Structurally identical to chatContext's ChatRequestPayload. */
export interface ChatPayload {
  message: string
  history: { role: 'user' | 'assistant'; text: string }[]
  memories: string[]
}
export interface ChatResponse {
  reply: string
  provider: string
}
export const aiApi = {
  status: () => api<AiStatus>('/ai/status'),
  /** One assistant turn. Nothing is stored by the server. 503 ai_disabled, 502 ai_failed, 429 rate_limited are ApiErrors with a code. */
  chat: (payload: ChatPayload) => api<ChatResponse>('/ai/chat', { method: 'POST', body: payload }),
  /** Sends the (already shrunk) photo as multipart form data. Not stored by the server. */
  foodScan: (image: Blob, opts: { hint?: string; mealType?: MealType } = {}) => {
    const form = new FormData()
    form.append('image', image, 'meal.jpg')
    if (opts.hint?.trim()) form.append('hint', opts.hint.trim().slice(0, 200))
    if (opts.mealType) form.append('mealType', opts.mealType)
    return api<FoodScanResponse>('/ai/food-scan', { method: 'POST', body: form })
  },
  /** Sends a recording for text only. 503 ai_disabled, 502 ai_failed, 429 rate_limited are ApiErrors with a code. */
  transcribe: (audio: Blob, filename: string, language?: string) => {
    const form = new FormData()
    form.append('audio', audio, filename)
    if (language) form.append('language', language)
    return api<TranscribeResponse>('/ai/transcribe', { method: 'POST', body: form })
  },
}
