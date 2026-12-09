import { reportHttpResponse, reportNetworkFailure } from './offline/connectivity'

import { API_BASE } from './apiBase'
import { isGatewayError, probeServerOnce, wakeServer, WAKE_FRIENDLY_ERROR } from './serverWake'

const BASE = API_BASE
const GET_GATEWAY_RETRIES = 3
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

async function isBackendJsonError(res: Response): Promise<boolean> {
  try {
    const json: unknown = JSON.parse(await res.clone().text())
    return typeof json === 'object' && json !== null && typeof (json as { error?: unknown }).error === 'string'
  } catch {
    return false
  }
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

  const method = options.method ?? 'GET'
  const init: RequestInit = {
    method,
    headers,
    body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
  }
  // Only GET is repeated automatically; other methods could duplicate a write.
  const maxRetries = method.toUpperCase() === 'GET' ? GET_GATEWAY_RETRIES : 0

  let res: Response | undefined
  for (let attempt = 0; ; attempt++) {
    let networkFailed = false
    res = undefined
    try {
      res = await fetch(url, init)
    } catch {
      networkFailed = true
      reportNetworkFailure()
    }
    if (!networkFailed && res) {
      // Any HTTP response, whatever its status, means the server is reachable (Requirement 11.5).
      reportHttpResponse()
    }
    // A gateway status whose body is Bloomly's own JSON error came from the backend itself (it is awake),
    // so only bare proxy/platform responses and network failures are retried.
    const retryable =
      networkFailed || (res !== undefined && isGatewayError(res.status) && !(await isBackendJsonError(res)))
    if (!retryable || attempt >= maxRetries) break
    if (networkFailed) {
      // A request that never reached the server: retry only if the server answers a health check now.
      // A device that is truly offline fails fast instead of waiting up to 90 s.
      if (!(await probeServerOnce())) break
    } else {
      await wakeServer()
    }
  }
  if (!res) {
    throw new ApiError(0, 'Cannot reach the server. Please check your connection.')
  }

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
        : isGatewayError(res.status)
          ? WAKE_FRIENDLY_ERROR
          : `Request failed (${res.status})`
    // Expired/invalid session: clear it and go to login. Auth endpoints report bad credentials as 401 themselves.
    const code = json && typeof json === 'object' && typeof (json as { code?: unknown }).code === 'string' ? (json as { code: string }).code : undefined
    // A wrong Partner or account password on the lock endpoints is also a 401, but the session is fine.
    const wrongPassword = path.startsWith('/partner/lock') && (code === 'wrong_partner_password' || code === 'wrong_account_password')
    if (res.status === 401 && !path.startsWith('/auth/') && !wrongPassword) {
      clearSession('expired')
      if (!['/login', '/register'].includes(window.location.pathname)) window.location.assign('/login')
    }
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
