/**
 * The free-plan backend sleeps when idle and takes up to a minute to wake, while the hosting proxy
 * answers 504 after about 30 s. These helpers wake the server early and let callers wait for it.
 */
import { API_BASE } from './apiBase'

export const WAKE_POLL_INTERVAL_MS = 3_000
export const WAKE_MAX_WAIT_MS = 90_000
export const WAKE_NOTICE_DELAY_MS = 1_500
export const WAKE_NOTICE = 'Waking up Bloomly. This can take up to a minute the first time.'
export const WAKE_FRIENDLY_ERROR = 'Bloomly is taking longer than usual to wake up. Please try again in a moment.'

/** 502, 503 and 504 mean a gateway could not reach the backend, usually because it is still waking. */
export function isGatewayError(status: number): boolean {
  return status === 502 || status === 503 || status === 504
}

/**
 * True for an error that api() built from a bare gateway response (502/503/504 with no JSON error body
 * from Bloomly itself). Backend replies such as `ai_disabled` carry their own message and are not matched.
 */
export function isWakeError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const e = err as { status?: unknown; message?: unknown }
  return typeof e.status === 'number' && isGatewayError(e.status) && e.message === WAKE_FRIENDLY_ERROR
}

let inFlight: Promise<boolean> | null = null

async function probeHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/health`, { method: 'GET', headers: { Accept: 'application/json' } })
    return res.status === 200
  } catch {
    return false
  }
}

async function runWake(): Promise<boolean> {
  const deadline = Date.now() + WAKE_MAX_WAIT_MS
  for (;;) {
    if (await probeHealth()) return true
    if (Date.now() + WAKE_POLL_INTERVAL_MS > deadline) return false
    await new Promise<void>((resolve) => setTimeout(resolve, WAKE_POLL_INTERVAL_MS))
  }
}

/**
 * Pings `GET /api/health` without credentials until it answers 200. All concurrent callers share one
 * promise. Resolves true once the server is awake, or false after 90 s. Never rejects.
 */
export function wakeServer(): Promise<boolean> {
  if (!inFlight) {
    const run = runWake().finally(() => {
      if (inFlight === run) inFlight = null
    })
    inFlight = run
  }
  return inFlight
}

/** One health check without polling. Used to tell a passing network blip from a device that is really offline. */
export function probeServerOnce(): Promise<boolean> {
  return probeHealth()
}

/**
 * Waits for the server and calls `onSlow(true)` only if that takes longer than 1.5 s. `onSlow(false)`
 * is called when the wait ends, if the notice was shown.
 */
export async function waitForServer(onSlow: (slow: boolean) => void): Promise<boolean> {
  let shown = false
  const timer = setTimeout(() => {
    shown = true
    onSlow(true)
  }, WAKE_NOTICE_DELAY_MS)
  try {
    return await wakeServer()
  } finally {
    clearTimeout(timer)
    if (shown) onSlow(false)
  }
}

/** Test-only: forgets the shared in-flight wake promise. */
export function resetServerWakeForTests(): void {
  inFlight = null
}
