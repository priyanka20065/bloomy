import { reportHttpResponse, reportNetworkFailure } from './offline/connectivity'

const BASE = '/api'
export const TOKEN_KEY = 'bloomly.token'
export const USER_KEY = 'bloomly.user'

export class ApiError extends Error {
  status: number
  /** Machine code from the server's error body (for example ai_disabled), when it sends one. */
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY)

export type SessionClearReason = 'signout' | 'expired'
export type SessionClearListener = (reason: SessionClearReason) => void

const sessionClearListeners = new Set<SessionClearListener>()

/** Subscribes to synchronous session clears. The returned unsubscribe function is idempotent. */
export function subscribeSessionClear(listener: SessionClearListener): () => void {
  sessionClearListeners.add(listener)
  return () => {
    sessionClearListeners.delete(listener)
  }
}

export function clearSession(reason: SessionClearReason = 'signout'): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  for (const listener of [...sessionClearListeners]) listener(reason)
}

export async function api<T = unknown>(
  path: string,
  options: {
    method?: string
    body?: unknown | FormData
    query?: Record<string, string | undefined>
    headers?: Readonly<Record<string, string>>
    /** Reject an otherwise successful response unless it has this exact status. */
    expectedStatus?: number
  } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  // Callers may add or replace ordinary headers (including Accept), but authentication and body
  // serialization stay owned by this wrapper. Header names are case-insensitive at the fetch boundary.
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    const normalizedName = name.toLowerCase()
    if (normalizedName === 'authorization' || normalizedName === 'content-type') continue
    const existingName = Object.keys(headers).find((header) => header.toLowerCase() === normalizedName)
    if (existingName) delete headers[existingName]
    headers[name] = value
  }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData
  // A FormData body gets its multipart Content-Type (with boundary) from the browser, so none is set here.
  if (options.body !== undefined && !isForm) headers['Content-Type'] = 'application/json'

  let url = BASE + path
  if (options.query) {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(options.query)) if (v) qs.set(k, v)
    const s = qs.toString()
    if (s) url += `?${s}`
  }

  let res: Response
  try {
    res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
    })
  } catch {
    reportNetworkFailure()
    throw new ApiError(0, 'Cannot reach the server. Please check your connection.')
  }
  // Any HTTP response, whatever its status, means the server is reachable (Requirement 11.5).
  reportHttpResponse()

  if (res.status === 204) {
    if (options.expectedStatus !== undefined && res.status !== options.expectedStatus) {
      throw new ApiError(
        res.status,
        `Expected response status ${options.expectedStatus} but received ${res.status}`,
      )
    }
    return undefined as T
  }
  const text = await res.text()
  let json: unknown = null
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
  }

  if (!res.ok) {
    const msg =
      json && typeof json === 'object' && 'error' in json && typeof (json as { error: unknown }).error === 'string'
        ? (json as { error: string }).error
        : `Request failed (${res.status})`
    // Expired/invalid session: clear it and go to login. Auth endpoints report bad credentials as 401 themselves.
    if (res.status === 401 && !path.startsWith('/auth/')) {
      clearSession('expired')
      if (!['/login', '/register'].includes(window.location.pathname)) window.location.assign('/login')
    }
    const code = json && typeof json === 'object' && typeof (json as { code?: unknown }).code === 'string' ? (json as { code: string }).code : undefined
    throw new ApiError(res.status, msg, code)
  }
  if (options.expectedStatus !== undefined && res.status !== options.expectedStatus) {
    throw new ApiError(
      res.status,
      `Expected response status ${options.expectedStatus} but received ${res.status}`,
    )
  }
  return json as T
}
