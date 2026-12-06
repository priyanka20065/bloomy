/**
 * Service worker registration gating and update detection (Requirements 18.1, 19.1, 19.2, 27.14).
 * The container, registration and workers are small in-memory fakes that fire their listeners on demand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyUpdate,
  isUpdateAvailable,
  registerServiceWorker,
  resetServiceWorkerForTests,
  subscribeUpdate,
  type ContainerLike,
  type RegistrationLike,
  type WorkerLike,
} from '../lib/pwa/register'

class FakeWorker implements WorkerLike {
  state = 'installing'
  postMessage = vi.fn()
  private readonly listeners: Array<() => void> = []
  addEventListener(_type: 'statechange', listener: () => void): void {
    this.listeners.push(listener)
  }
  setState(state: string): void {
    this.state = state
    for (const l of [...this.listeners]) l()
  }
}

class FakeRegistration implements RegistrationLike {
  waiting: FakeWorker | null = null
  installing: FakeWorker | null = null
  private readonly listeners: Array<() => void> = []
  addEventListener(_type: 'updatefound', listener: () => void): void {
    this.listeners.push(listener)
  }
  findUpdate(worker: FakeWorker): void {
    this.installing = worker
    for (const l of [...this.listeners]) l()
  }
}

class FakeContainer implements ContainerLike {
  controller: object | null
  readonly registration = new FakeRegistration()
  readonly register = vi.fn(async (_url: string, _options: { scope: string }) => this.registration)
  private readonly listeners: Array<() => void> = []
  constructor(controller: object | null = null) {
    this.controller = controller
  }
  addEventListener(_type: 'controllerchange', listener: () => void): void {
    this.listeners.push(listener)
  }
  changeController(): void {
    this.controller = {}
    for (const l of [...this.listeners]) l()
  }
}

/** Installs (or removes) a `navigator.serviceWorker` and `window.isSecureContext` for the default-detection path. */
function setNavigatorContainer(container: ContainerLike | undefined): void {
  if (container) {
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true })
  } else {
    Reflect.deleteProperty(navigator, 'serviceWorker')
  }
}
function setSecureContext(value: boolean): void {
  Object.defineProperty(window, 'isSecureContext', { value, configurable: true })
}

const savedSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext')

afterEach(() => {
  resetServiceWorkerForTests()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  if (savedSecure) Object.defineProperty(window, 'isSecureContext', savedSecure)
  else Reflect.deleteProperty(window, 'isSecureContext')
})

/** Registers with every gate passing and returns the fakes plus a reload spy. */
async function start(controller: object | null = {}) {
  const container = new FakeContainer(controller)
  const reload = vi.fn()
  await registerServiceWorker({ prod: true, secure: true, container, reload })
  return { container, registration: container.registration, reload }
}

describe('registration gating', () => {
  it('does not register in development', async () => {
    const container = new FakeContainer()
    await registerServiceWorker({ prod: false, secure: true, container, reload: vi.fn() })
    expect(container.register).not.toHaveBeenCalled()

    vi.stubEnv('PROD', false)
    setSecureContext(true)
    await registerServiceWorker({ container })
    expect(container.register).not.toHaveBeenCalled()
  })

  it('does not register on an insecure origin', async () => {
    const container = new FakeContainer()
    await registerServiceWorker({ prod: true, secure: false, container })
    expect(container.register).not.toHaveBeenCalled()

    setSecureContext(false)
    await registerServiceWorker({ prod: true, container })
    expect(container.register).not.toHaveBeenCalled()
  })

  it('does nothing when the browser has no service worker support', async () => {
    vi.stubEnv('PROD', true)
    setSecureContext(true)
    setNavigatorContainer(undefined)
    expect('serviceWorker' in navigator).toBe(false)
    await expect(registerServiceWorker()).resolves.toBeUndefined()
    expect(isUpdateAvailable()).toBe(false)
  })

  it('registers /sw.js with scope / when every gate passes', async () => {
    const { container } = await start()
    expect(container.register).toHaveBeenCalledTimes(1)
    expect(container.register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
  })

  it('uses import.meta.env.PROD, window.isSecureContext and navigator.serviceWorker by default', async () => {
    vi.stubEnv('PROD', true)
    setSecureContext(true)
    const container = new FakeContainer()
    setNavigatorContainer(container)
    await registerServiceWorker({ reload: vi.fn() })
    expect(container.register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
  })
})

describe('update detection', () => {
  it('reports an existing waiting worker when a controller exists', async () => {
    const container = new FakeContainer({})
    container.registration.waiting = new FakeWorker()
    const seen: boolean[] = []
    subscribeUpdate((available) => seen.push(available))
    await registerServiceWorker({ prod: true, secure: true, container, reload: vi.fn() })
    expect(isUpdateAvailable()).toBe(true)
    expect(seen).toEqual([false, true])
  })

  it('reports an update when a new worker reaches installed via updatefound', async () => {
    const { registration } = await start({})
    const seen: boolean[] = []
    subscribeUpdate((available) => seen.push(available))
    expect(seen).toEqual([false])

    const worker = new FakeWorker()
    registration.findUpdate(worker)
    expect(isUpdateAvailable()).toBe(false)
    worker.setState('installed')
    expect(isUpdateAvailable()).toBe(true)
    expect(seen).toEqual([false, true])

    const late: boolean[] = []
    subscribeUpdate((available) => late.push(available))
    expect(late).toEqual([true])
  })

  it('reports no update on the first install, when nothing controls the page', async () => {
    const { registration } = await start(null)
    const seen: boolean[] = []
    subscribeUpdate((available) => seen.push(available))
    const worker = new FakeWorker()
    registration.findUpdate(worker)
    worker.setState('installed')
    expect(isUpdateAvailable()).toBe(false)
    expect(seen).toEqual([false])
  })
})

describe('applying an update', () => {
  async function startWithWaiting() {
    const fakes = await start({})
    const worker = new FakeWorker()
    fakes.registration.findUpdate(worker)
    worker.setState('installed')
    fakes.registration.waiting = worker
    expect(isUpdateAvailable()).toBe(true)
    return { ...fakes, worker }
  }

  it('posts SKIP_WAITING to the waiting worker', async () => {
    const { worker } = await startWithWaiting()
    applyUpdate()
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })

  it('does not reload on a controllerchange that applyUpdate did not request', async () => {
    const { container, reload } = await startWithWaiting()
    container.changeController()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads exactly once after applyUpdate, even with two controllerchange events', async () => {
    const { container, reload } = await startWithWaiting()
    applyUpdate()
    expect(reload).not.toHaveBeenCalled()
    container.changeController()
    container.changeController()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
