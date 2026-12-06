/**
 * Phase 10 service worker registration and update detection.
 *
 * Registration is gated (Requirement 18.1): it runs only in a production
 * build, on a secure origin, in a browser that exposes `navigator.serviceWorker`.
 * Otherwise every export is a harmless no-op.
 *
 * Update flow (Requirements 19.1, 19.2): when a new worker is installed and
 * waiting while an older worker controls the page, subscribers are told an
 * update is available. `applyUpdate()` asks the waiting worker to activate with
 * `{ type: 'SKIP_WAITING' }` and reloads the page exactly once on the next
 * `controllerchange`. A `controllerchange` that was not requested by
 * `applyUpdate()` (for example the first install claiming clients) never
 * reloads.
 *
 * This module does not import `./sw` (the worker entry); the message shape is
 * duplicated here on purpose.
 */

/** The only message the worker accepts to activate a waiting version. */
const SKIP_WAITING_MESSAGE = { type: 'SKIP_WAITING' } as const

const SW_URL = '/sw.js'
const SW_SCOPE = '/'

/** Minimal shape of a `ServiceWorker` used here. */
export interface WorkerLike {
  readonly state: string
  postMessage(message: unknown): void
  addEventListener(type: 'statechange', listener: () => void): void
}

/** Minimal shape of a `ServiceWorkerRegistration` used here. */
export interface RegistrationLike {
  readonly waiting: WorkerLike | null
  readonly installing: WorkerLike | null
  addEventListener(type: 'updatefound', listener: () => void): void
}

/** Minimal shape of a `ServiceWorkerContainer` used here. */
export interface ContainerLike {
  readonly controller: object | null
  register(url: string, options: { scope: string }): Promise<RegistrationLike>
  addEventListener(type: 'controllerchange', listener: () => void): void
}

/** Optional injection points; each defaults to the real browser value. */
export interface RegisterOptions {
  /** Defaults to `import.meta.env.PROD`, read at call time. */
  prod?: boolean
  /** Defaults to `window.isSecureContext`. */
  secure?: boolean
  /** Defaults to `navigator.serviceWorker` when `'serviceWorker' in navigator`. */
  container?: ContainerLike
  /** Defaults to `window.location.reload()`. */
  reload?: () => void
}

type UpdateListener = (available: boolean) => void

let started = false
let epoch = 0
let waitingWorker: WorkerLike | null = null
let applyRequested = false
let reloaded = false
let reloadPage: () => void = defaultReload
const listeners = new Set<UpdateListener>()

function defaultReload(): void {
  window.location.reload()
}

function defaultContainer(): ContainerLike | undefined {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined
  const container: ContainerLike = navigator.serviceWorker
  return container
}

function setWaiting(worker: WorkerLike): void {
  const wasAvailable = waitingWorker !== null
  waitingWorker = worker
  if (wasAvailable) return
  for (const listener of [...listeners]) listener(true)
}

function waitForLoad(): Promise<void> {
  if (typeof document === 'undefined' || document.readyState === 'complete') {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    window.addEventListener('load', () => resolve(), { once: true })
  })
}

function watch(registration: RegistrationLike, container: ContainerLike, myEpoch: number): void {
  container.addEventListener('controllerchange', () => {
    if (myEpoch !== epoch || !applyRequested || reloaded) return
    reloaded = true
    reloadPage()
  })

  if (registration.waiting && container.controller) {
    setWaiting(registration.waiting)
  }

  registration.addEventListener('updatefound', () => {
    if (myEpoch !== epoch) return
    const installing = registration.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (myEpoch !== epoch) return
      if (installing.state === 'installed' && container.controller) {
        setWaiting(registration.waiting ?? installing)
      }
    })
  })
}

/**
 * Registers `/sw.js` with scope `/` when the gate passes; otherwise resolves
 * without doing anything. Waits for the window `load` event when the document
 * is still loading. Registration errors are swallowed silently. Calling it
 * again after a successful start is a no-op.
 */
export async function registerServiceWorker(options: RegisterOptions = {}): Promise<void> {
  if (started) return
  const prod = options.prod ?? import.meta.env.PROD
  const secure =
    options.secure ?? (typeof window !== 'undefined' && window.isSecureContext === true)
  const container = options.container ?? defaultContainer()
  if (!prod || !secure || !container) return

  started = true
  const myEpoch = epoch
  reloadPage = options.reload ?? defaultReload

  await waitForLoad()
  if (myEpoch !== epoch) return

  let registration: RegistrationLike
  try {
    registration = await container.register(SW_URL, { scope: SW_SCOPE })
  } catch {
    if (myEpoch === epoch) started = false
    return
  }
  if (myEpoch !== epoch) return
  watch(registration, container, myEpoch)
}

/** True while a new worker is installed and waiting behind an older controller. */
export function isUpdateAvailable(): boolean {
  return waitingWorker !== null
}

/**
 * Subscribes to update availability. The callback is called immediately with
 * the current state, then with `true` when an update becomes available.
 * Returns an unsubscribe function.
 */
export function subscribeUpdate(cb: UpdateListener): () => void {
  listeners.add(cb)
  cb(isUpdateAvailable())
  return () => {
    listeners.delete(cb)
  }
}

/**
 * Asks the waiting worker to activate. The page reloads once, on the next
 * `controllerchange`. Does nothing when no update is waiting.
 */
export function applyUpdate(): void {
  const worker = waitingWorker
  if (!worker) return
  applyRequested = true
  worker.postMessage(SKIP_WAITING_MESSAGE)
}

/** Test-only: forgets all module state and detaches earlier registrations. */
export function resetServiceWorkerForTests(): void {
  epoch += 1
  started = false
  waitingWorker = null
  applyRequested = false
  reloaded = false
  reloadPage = defaultReload
  listeners.clear()
}
