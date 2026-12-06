/**
 * Connectivity_State store (Phase 10, Requirement 11.1-11.5).
 * Starts from `navigator.onLine` (online when navigator is absent), follows the window `online` and
 * `offline` events, and is corrected by API outcomes: a Network_Failure (ApiError status 0) sets
 * `offline`, and any HTTP response, whatever its status, sets `online`.
 * Subscribers are notified only when the state actually changes.
 */
import { useSyncExternalStore } from 'react'

export type ConnectivityState = 'online' | 'offline'

type Listener = (state: ConnectivityState) => void

const readNavigator = (): ConnectivityState =>
  typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online'

let state: ConnectivityState = readNavigator()
const listeners = new Set<Listener>()
let windowAttached = false

function setState(next: ConnectivityState): void {
  if (next === state) return
  state = next
  for (const listener of [...listeners]) listener(state)
}

const onOnline = (): void => setState('online')
const onOffline = (): void => setState('offline')

/** Attaches the window listeners once; a no-op outside a browser-like environment. */
function attachWindowListeners(): void {
  if (windowAttached || typeof window === 'undefined') return
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  windowAttached = true
}

attachWindowListeners()

export function getConnectivity(): ConnectivityState {
  return state
}

/** Registers a listener for state changes and returns its unsubscribe function. */
export function subscribeConnectivity(listener: Listener): () => void {
  attachWindowListeners()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A request ended without an HTTP response (ApiError status 0). */
export function reportNetworkFailure(): void {
  setState('offline')
}

/** A request received an HTTP response of any status. */
export function reportHttpResponse(): void {
  setState('online')
}

/** React hook returning the current Connectivity_State. */
export function useConnectivity(): ConnectivityState {
  return useSyncExternalStore(subscribeConnectivity, getConnectivity, getConnectivity)
}

/** Test-only: re-reads `navigator.onLine` and drops every subscriber. Window listeners stay attached. */
export function resetConnectivityForTests(): void {
  listeners.clear()
  state = readNavigator()
  attachWindowListeners()
}
