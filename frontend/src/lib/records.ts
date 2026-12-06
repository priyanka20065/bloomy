import { api } from './api'
import { careWriteHeaders } from './careTime'

/** Maximum Record API client-id length shared with the backend contract. */
export const MAX_RECORD_CLIENT_ID_LENGTH = 96

/** User-scoped idempotency key, limited to 96 characters by the Record API. */
export type RecordClientId = string

export interface RecordView<T = Record<string, unknown>> {
  id: string
  type: string
  clientId: RecordClientId | null
  date: string | null
  data: T
  createdAt: string
  updatedAt: string
}

export interface RecordInput<T = Record<string, unknown>> {
  clientId?: RecordClientId
  date?: string | null
  data: T
}

export interface SyncItem {
  type: string
  clientId: RecordClientId
  date?: string
  data: Record<string, unknown>
}

export interface RecordWriteOptions {
  /** Include the device UTC offset required by Phase 8 local-day validation. */
  care?: boolean
}

export const newClientId = (): RecordClientId => crypto.randomUUID()

const checkedClientId = (clientId: RecordClientId): RecordClientId => {
  if (clientId.length > MAX_RECORD_CLIENT_ID_LENGTH) {
    throw new RangeError(`clientId must be at most ${MAX_RECORD_CLIENT_ID_LENGTH} characters`)
  }
  return clientId
}

const writeRequestOptions = (
  options?: RecordWriteOptions,
): { headers?: Readonly<Record<string, string>> } => options?.care ? { headers: careWriteHeaders() } : {}

export interface RecordDeleteOptions {
  /** Require the Record API's transactional delete acknowledgement. */
  requireNoContent?: boolean
}

export const records = {
  list: <T = Record<string, unknown>>(type: string, range: { from?: string; to?: string } = {}) =>
    api<RecordView<T>[]>(`/records/${type}`, { query: range }),

  create: <T = Record<string, unknown>>(type: string, input: RecordInput<T>, options?: RecordWriteOptions) => {
    const clientId = checkedClientId(input.clientId ?? newClientId())
    return api<RecordView<T>>(`/records/${type}`, {
      method: 'POST',
      body: { ...input, clientId },
      ...writeRequestOptions(options),
    })
  },

  update: <T = Record<string, unknown>>(
    type: string,
    id: string,
    input: { date?: string | null; data: T },
    options?: RecordWriteOptions,
  ) => api<RecordView<T>>(`/records/${type}/${id}`, {
    method: 'PUT',
    body: input,
    ...writeRequestOptions(options),
  }),

  remove: (type: string, id: string, options?: RecordDeleteOptions) =>
    api<void>(`/records/${type}/${id}`, {
      method: 'DELETE',
      expectedStatus: options?.requireNoContent ? 204 : undefined,
    }),

  sync: (items: SyncItem[], options?: RecordWriteOptions) => {
    for (const item of items) checkedClientId(item.clientId)
    return api<{ records: RecordView[] }>('/records/sync', {
      method: 'POST',
      body: { items },
      ...writeRequestOptions(options),
    })
  },
}
