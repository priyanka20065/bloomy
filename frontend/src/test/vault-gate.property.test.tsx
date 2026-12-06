// Feature: phase-8-medical-care, Property 12: Vault gate is a no-fetch, memory-only state machine with complete cleanup
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.8, 10.9, 10.10, 10.11, 10.12, 10.13, 10.14, 10.15, 10.16, 10.17, 10.18, 10.19, 11.9, 11.11, 11.12, 11.13, 11.21, 14.7, 14.8, 14.10, 16.10, 16.11, 18.8, 18.9, 18.10**
import { act, renderHook } from '@testing-library/react'
import fc, { type AsyncCommand } from 'fast-check'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth, type User } from '../lib/auth'
import {
  VAULT_UNLOCK_ERROR,
  useVaultGate,
  type VaultGateStatus,
  type VaultLockReason,
} from '../lib/hooks/useVaultGate'
import { setVisibility } from './media'

const FIVE_MINUTES_MS = 5 * 60 * 1000
const BASE_TIME_MS = Date.parse('2026-03-12T12:00:00.000Z')
const mainToken = 'main-session-token'
const mainUser: User = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  profile: null,
}

type UnlockOutcome = 'success' | 'failure' | 'mismatch'
type ActivityKind =
  | 'keyboard'
  | 'pointer'
  | 'touch'
  | 'preview'
  | 'upload'
  | 'download'
  | 'search'
  | 'filter'
  | 'sort'
  | 'edit'
  | 'save'
type DeadlineEdge = 'one-ms-before' | 'at-deadline' | 'one-ms-after'
type AuthChangeKind = 'token' | 'user'
type SessionClearKind = 'signout' | 'expired'

type ModelAuth = {
  token: string
  user: User
}

interface ProtectedState {
  itemMetadata: string[]
  attachmentMetadata: string[]
  plaintext: Blob | null
  previewUrl: string | null
  count: number | null
  pendingDisplay: string | null
}

interface ProtectedRequest {
  kind: 'records' | 'metadata'
  status: VaultGateStatus
  body: BodyInit | null | undefined
}

interface LockPublication {
  cleanupIndex: number
  renderIndex: number
  clear: boolean
  urlsRevokedBeforePublication: boolean
}

interface GateProbe {
  currentStatus: VaultGateStatus
  cleanupCount: number
  events: string[]
  protectedRequests: ProtectedRequest[]
  createdUrls: Set<string>
  revocations: Map<string, number>
  publications: LockPublication[]
  awaitingPublication: { cleanupIndex: number; urls: string[] } | null
}

interface GateHarness {
  gate: ReturnType<typeof useVaultGate>
  auth: ReturnType<typeof useAuth>
  protectedState: ProtectedState
  addObjectUrls(count: number): string[]
  activeObjectUrls(): string[]
}

interface MountedHarness {
  result: { readonly current: GateHarness }
  unmount(): void
}

interface GateModel {
  status: VaultGateStatus
  error: string | null
  lockReason: VaultLockReason
  now: number
  deadline: number | null
  visibility: 'hidden' | 'visible'
  auth: ModelAuth | null
  authRevision: number
  unlockAttempt: number
  successfulUnlocks: number
  cleanupCount: number
  activeUrls: Set<string>
  createdUrls: Set<string>
  expectedRevocations: Map<string, number>
}

interface GateReal {
  probe: GateProbe
  mounted: MountedHarness | null
  initialHref: string
  forbiddenSecrets: Set<string>
  verificationResponse: Promise<Response> | null
  authChangeResponse: Response | null
}

type GateCommand = AsyncCommand<GateModel, GateReal>

const fetchMock = vi.fn()
const indexedDbOpen = vi.fn()
const indexedDbDelete = vi.fn()
const indexedDbDatabases = vi.fn()
const consoleOutput: string[] = []
let activeReal: GateReal | null = null
let objectUrlSerial = 0

const emptyProtectedState = (): ProtectedState => ({
  itemMetadata: [],
  attachmentMetadata: [],
  plaintext: null,
  previewUrl: null,
  count: null,
  pendingDisplay: null,
})

const protectedStateIsClear = (state: ProtectedState): boolean =>
  state.itemMetadata.length === 0
  && state.attachmentMetadata.length === 0
  && state.plaintext === null
  && state.previewUrl === null
  && state.count === null
  && state.pendingDisplay === null

const jsonResponse = (status: number, body: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve
  })
  return { promise, resolve }
}

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>
}

function useGateHarness(probe: GateProbe): GateHarness {
  const gate = useVaultGate()
  const auth = useAuth()
  const [protectedState, setProtectedState] = useState<ProtectedState>(emptyProtectedState)
  const protectedRef = useRef(protectedState)
  const statusRef = useRef(gate.status)
  const activeUrlsRef = useRef(new Set<string>())

  protectedRef.current = protectedState
  statusRef.current = gate.status
  probe.currentStatus = gate.status

  const clearSensitiveState = useCallback(() => {
    const cleanupIndex = probe.events.push(
      `cleanup:${statusRef.current}:${protectedStateIsClear(protectedRef.current) ? 'clear' : 'sensitive'}`,
    ) - 1
    const urls = [...activeUrlsRef.current]
    probe.cleanupCount += 1
    for (const url of urls) URL.revokeObjectURL(url)
    activeUrlsRef.current.clear()
    const cleared = emptyProtectedState()
    protectedRef.current = cleared
    setProtectedState(cleared)
    probe.awaitingPublication = { cleanupIndex, urls }
  }, [probe])

  useEffect(() => gate.onLock(clearSensitiveState), [clearSensitiveState, gate.onLock])

  useEffect(() => {
    if (gate.status !== 'unlocked') return

    void fetch('/api/records/vault_item')
    void fetch('/api/files?purpose=vault')
    const loaded: ProtectedState = {
      itemMetadata: ['Private report'],
      attachmentMetadata: ['private-report.pdf'],
      plaintext: null,
      previewUrl: null,
      count: 1,
      pendingDisplay: 'Private report ready',
    }
    protectedRef.current = loaded
    setProtectedState(loaded)
  }, [gate.status])

  const addObjectUrls = useCallback((count: number): string[] => {
    if (statusRef.current !== 'unlocked') return []
    const created = Array.from({ length: count }, () => {
      const url = URL.createObjectURL(new Blob(['vault plaintext'], { type: 'application/pdf' }))
      activeUrlsRef.current.add(url)
      return url
    })
    if (created.length > 0) {
      const next: ProtectedState = {
        ...protectedRef.current,
        plaintext: new Blob(['vault plaintext'], { type: 'application/pdf' }),
        previewUrl: created.at(-1) ?? null,
      }
      protectedRef.current = next
      setProtectedState(next)
    }
    return created
  }, [])

  const activeObjectUrls = useCallback(() => [...activeUrlsRef.current], [])

  const clear = protectedStateIsClear(protectedState)
  const renderIndex = probe.events.push(`render:${gate.status}:${clear ? 'clear' : 'sensitive'}`) - 1
  if (gate.status === 'locked' && probe.awaitingPublication !== null) {
    const pending = probe.awaitingPublication
    probe.publications.push({
      cleanupIndex: pending.cleanupIndex,
      renderIndex,
      clear,
      urlsRevokedBeforePublication: pending.urls.every((url) => probe.revocations.get(url) === 1),
    })
    probe.awaitingPublication = null
  }

  return {
    gate,
    auth,
    protectedState,
    addObjectUrls,
    activeObjectUrls,
  }
}

function currentHarness(real: GateReal): GateHarness {
  if (real.mounted === null) throw new Error('Vault gate harness is not mounted')
  return real.mounted.result.current
}

function mountHarness(real: GateReal): void {
  real.mounted = renderHook(() => useGateHarness(real.probe), { wrapper })
}

function unmountHarness(real: GateReal): void {
  real.mounted?.unmount()
  real.mounted = null
}

function storageEntries(storage: Storage): [string, string][] {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index) ?? ''
    return [key, storage.getItem(key) ?? '']
  })
}

function sortedEntries(map: ReadonlyMap<string, number>): [string, number][] {
  return [...map.entries()].sort(([left], [right]) => left.localeCompare(right))
}

function assertNoSensitivePersistence(model: GateModel, real: GateReal): void {
  const localEntries = storageEntries(localStorage)
  const sessionEntries = storageEntries(sessionStorage)
  const persistentText = [...localEntries, ...sessionEntries].flat().join('\n')
  const loggedText = consoleOutput.join('\n')

  expect(localEntries.map(([key]) => key).sort()).toEqual(
    model.auth === null ? [] : [TOKEN_KEY, USER_KEY].sort(),
  )
  expect(localStorage.getItem(TOKEN_KEY)).toBe(model.auth?.token ?? null)
  expect(localStorage.getItem(USER_KEY)).toBe(model.auth === null ? null : JSON.stringify(model.auth.user))
  expect(sessionEntries).toEqual([])
  expect(persistentText).not.toContain('bloomly.vault')
  expect(persistentText).not.toContain('unlocked')
  expect(window.location.href).toBe(real.initialHref)
  expect(indexedDbOpen).not.toHaveBeenCalled()
  expect(indexedDbDelete).not.toHaveBeenCalled()
  expect(indexedDbDatabases).not.toHaveBeenCalled()

  for (const secret of real.forbiddenSecrets) {
    expect(persistentText).not.toContain(secret)
    expect(window.location.href).not.toContain(secret)
    expect(loggedText).not.toContain(secret)
  }
  for (const url of real.probe.createdUrls) {
    expect(persistentText).not.toContain(url)
    expect(window.location.href).not.toContain(url)
    expect(loggedText).not.toContain(url)
  }
  expect(consoleOutput).toEqual([])
}

function assertInvariants(model: GateModel, real: GateReal): void {
  const harness = currentHarness(real)
  const actualActiveUrls = [...harness.activeObjectUrls()].sort()

  expect(harness.gate.status).toBe(model.status)
  expect(harness.gate.error).toBe(model.error)
  expect(harness.gate.lockReason).toBe(model.lockReason)
  expect(harness.auth.token).toBe(model.auth?.token ?? null)
  expect(harness.auth.user).toEqual(model.auth?.user ?? null)
  expect(Date.now()).toBe(model.now)

  if (model.status === 'unlocked') {
    expect(model.deadline).not.toBeNull()
    expect(model.deadline!).toBeGreaterThan(model.now)
    expect(protectedStateIsClear(harness.protectedState)).toBe(false)
    expect(vi.getTimerCount()).toBe(2)
  } else {
    expect(model.deadline).toBeNull()
    expect(protectedStateIsClear(harness.protectedState)).toBe(true)
    expect(actualActiveUrls).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  }

  expect(real.probe.protectedRequests).toHaveLength(model.successfulUnlocks * 2)
  expect(real.probe.protectedRequests.every((request) => request.status === 'unlocked')).toBe(true)
  expect(real.probe.protectedRequests.every((request) => request.body == null)).toBe(true)
  expect(real.probe.protectedRequests.filter((request) => request.kind === 'records')).toHaveLength(
    model.successfulUnlocks,
  )
  expect(real.probe.protectedRequests.filter((request) => request.kind === 'metadata')).toHaveLength(
    model.successfulUnlocks,
  )

  expect(real.probe.cleanupCount).toBe(model.cleanupCount)
  expect(real.probe.publications).toHaveLength(model.cleanupCount)
  for (const publication of real.probe.publications) {
    expect(publication.cleanupIndex).toBeLessThan(publication.renderIndex)
    expect(publication.clear).toBe(true)
    expect(publication.urlsRevokedBeforePublication).toBe(true)
  }

  expect(actualActiveUrls).toEqual([...model.activeUrls].sort())
  expect([...real.probe.createdUrls].sort()).toEqual([...model.createdUrls].sort())
  expect(sortedEntries(real.probe.revocations)).toEqual(sortedEntries(model.expectedRevocations))
  for (const count of real.probe.revocations.values()) expect(count).toBe(1)

  assertNoSensitivePersistence(model, real)
}

function transitionToLocked(model: GateModel, reason: VaultLockReason): boolean {
  if (model.status === 'locked') return false
  for (const url of model.activeUrls) model.expectedRevocations.set(url, 1)
  model.activeUrls.clear()
  model.status = 'locked'
  model.error = null
  model.lockReason = reason
  model.deadline = null
  model.cleanupCount += 1
  return true
}

function remountLocked(model: GateModel, real: GateReal, reason: VaultLockReason): void {
  transitionToLocked(model, reason)
  unmountHarness(real)
  model.status = 'locked'
  model.error = null
  model.lockReason = 'initial'
  model.deadline = null
  mountHarness(real)
}

class UnlockCommand implements GateCommand {
  constructor(
    private readonly outcome: UnlockOutcome,
    private readonly passwordNonce: number,
    private readonly urlCount: number,
  ) {}

  check(model: Readonly<GateModel>): boolean {
    return model.status === 'locked'
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    const password = `vault-password-${this.passwordNonce}`
    real.forbiddenSecrets.add(password)
    let passwordInput = password
    let cleared = 0
    const clearPassword = () => {
      passwordInput = ''
      cleared += 1
    }
    const protectedRequestCount = real.probe.protectedRequests.length

    if (model.auth === null) {
      let unlocked = true
      await act(async () => {
        unlocked = await currentHarness(real).gate.unlock(password, clearPassword)
      })
      expect(unlocked).toBe(false)
      expect(passwordInput).toBe('')
      expect(cleared).toBe(1)
      expect(real.probe.protectedRequests).toHaveLength(protectedRequestCount)
      model.error = VAULT_UNLOCK_ERROR
      assertInvariants(model, real)
      return
    }

    const pending = deferred<Response>()
    real.verificationResponse = pending.promise
    let unlockPromise!: Promise<boolean>
    act(() => {
      unlockPromise = currentHarness(real).gate.unlock(password, clearPassword)
    })

    expect(currentHarness(real).gate.status).toBe('verifying')
    expect(protectedStateIsClear(currentHarness(real).protectedState)).toBe(true)
    expect(currentHarness(real).activeObjectUrls()).toEqual([])
    expect(real.probe.protectedRequests).toHaveLength(protectedRequestCount)
    expect(vi.getTimerCount()).toBe(0)
    assertNoSensitivePersistence(model, real)

    model.unlockAttempt += 1
    const reauthenticationToken = `discarded-reauth-token-${model.unlockAttempt}`
    real.forbiddenSecrets.add(reauthenticationToken)
    const response = this.outcome === 'failure'
      ? jsonResponse(401, { error: 'Incorrect email or password' })
      : jsonResponse(200, {
        token: reauthenticationToken,
        user: this.outcome === 'mismatch'
          ? { ...model.auth.user, id: `${model.auth.user.id}-mismatch` }
          : model.auth.user,
      })

    let unlocked = false
    await act(async () => {
      pending.resolve(response)
      unlocked = await unlockPromise
    })
    real.verificationResponse = null

    expect(passwordInput).toBe('')
    expect(cleared).toBe(1)
    if (this.outcome === 'success' && model.visibility === 'visible') {
      expect(unlocked).toBe(true)
      model.status = 'unlocked'
      model.error = null
      model.deadline = model.now + FIVE_MINUTES_MS
      model.successfulUnlocks += 1
      let created: string[] = []
      act(() => {
        created = currentHarness(real).addObjectUrls(this.urlCount)
      })
      for (const url of created) {
        model.activeUrls.add(url)
        model.createdUrls.add(url)
      }
    } else if (this.outcome === 'success') {
      expect(unlocked).toBe(false)
      model.status = 'verifying'
      transitionToLocked(model, 'hidden')
    } else {
      expect(unlocked).toBe(false)
      model.status = 'locked'
      model.error = VAULT_UNLOCK_ERROR
      model.deadline = null
    }

    assertInvariants(model, real)
  }

  toString(): string {
    return `Unlock(${this.outcome}, urls=${this.urlCount})`
  }
}

class ActivityCommand implements GateCommand {
  constructor(private readonly kind: ActivityKind) {}

  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    act(() => currentHarness(real).gate.touch())
    if (model.status === 'unlocked') model.deadline = model.now + FIVE_MINUTES_MS
    assertInvariants(model, real)
  }

  toString(): string {
    return `Activity(${this.kind})`
  }
}

class AdvanceClockCommand implements GateCommand {
  constructor(private readonly milliseconds: number) {}

  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    act(() => vi.advanceTimersByTime(this.milliseconds))
    model.now += this.milliseconds
    if (model.status === 'unlocked' && model.deadline !== null && model.now >= model.deadline) {
      transitionToLocked(model, 'idle')
    }
    assertInvariants(model, real)
  }

  toString(): string {
    return `AdvanceClock(${this.milliseconds}ms)`
  }
}

class AdvanceToDeadlineCommand implements GateCommand {
  constructor(private readonly edge: DeadlineEdge) {}

  check(model: Readonly<GateModel>): boolean {
    return model.status === 'unlocked' && model.deadline !== null
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    const remaining = model.deadline! - model.now
    const offset = this.edge === 'one-ms-before' ? -1 : this.edge === 'one-ms-after' ? 1 : 0
    const milliseconds = Math.max(0, remaining + offset)
    act(() => vi.advanceTimersByTime(milliseconds))
    model.now += milliseconds
    if (model.now >= model.deadline!) transitionToLocked(model, 'idle')
    assertInvariants(model, real)
  }

  toString(): string {
    return `AdvanceToDeadline(${this.edge})`
  }
}

class VisibilityCommand implements GateCommand {
  constructor(private readonly visibility: 'hidden' | 'visible') {}

  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    act(() => setVisibility(this.visibility))
    model.visibility = this.visibility
    if (this.visibility === 'hidden') transitionToLocked(model, 'hidden')
    assertInvariants(model, real)
  }

  toString(): string {
    return `Visibility(${this.visibility})`
  }
}

class CreateUrlsCommand implements GateCommand {
  constructor(private readonly count: number) {}

  check(model: Readonly<GateModel>): boolean {
    return model.status === 'unlocked'
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    let created: string[] = []
    act(() => {
      created = currentHarness(real).addObjectUrls(this.count)
    })
    expect(created).toHaveLength(this.count)
    for (const url of created) {
      model.activeUrls.add(url)
      model.createdUrls.add(url)
    }
    assertInvariants(model, real)
  }

  toString(): string {
    return `CreateUrls(${this.count})`
  }
}

class ManualLockCommand implements GateCommand {
  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    const cleanupCount = real.probe.cleanupCount
    const wasLocked = model.status === 'locked'
    act(() => {
      currentHarness(real).gate.lock('manual')
      currentHarness(real).gate.lock('manual')
    })
    transitionToLocked(model, 'manual')
    expect(real.probe.cleanupCount - cleanupCount).toBe(wasLocked ? 0 : 1)
    assertInvariants(model, real)
  }

  toString(): string {
    return 'ManualLock(twice)'
  }
}

class NavigationCommand implements GateCommand {
  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    const protectedRequestCount = real.probe.protectedRequests.length
    remountLocked(model, real, 'navigation')
    expect(real.probe.protectedRequests).toHaveLength(protectedRequestCount)
    assertInvariants(model, real)
  }

  toString(): string {
    return 'NavigateAwayAndRemount'
  }
}

class SessionClearCommand implements GateCommand {
  constructor(private readonly kind: SessionClearKind) {}

  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    if (this.kind === 'signout') {
      act(() => currentHarness(real).auth.logout())
      transitionToLocked(model, 'signout')
      model.auth = null
    } else {
      const wasUnlocked = model.status === 'unlocked'
      act(() => clearSession('expired'))
      transitionToLocked(model, 'expired')
      if (wasUnlocked) {
        expect(currentHarness(real).gate).toMatchObject({ status: 'locked', lockReason: 'expired' })
      }
      unmountHarness(real)
      model.auth = null
      model.status = 'locked'
      model.error = null
      model.lockReason = 'initial'
      model.deadline = null
      mountHarness(real)
    }
    assertInvariants(model, real)
  }

  toString(): string {
    return `SessionClear(${this.kind})`
  }
}

class AuthChangeCommand implements GateCommand {
  constructor(private readonly kind: AuthChangeKind) {}

  check(): boolean {
    return true
  }

  async run(model: GateModel, real: GateReal): Promise<void> {
    model.authRevision += 1
    const baseUser = model.auth?.user ?? mainUser
    const user = this.kind === 'user'
      ? {
        ...baseUser,
        id: `changed-user-${model.authRevision}`,
        email: `changed-${model.authRevision}@example.com`,
      }
      : baseUser
    const auth: ModelAuth = {
      token: `main-session-${this.kind}-${model.authRevision}`,
      user,
    }
    const password = `account-password-${model.authRevision}`
    real.forbiddenSecrets.add(password)
    real.authChangeResponse = jsonResponse(200, auth)

    await act(async () => {
      await currentHarness(real).auth.login(user.email, password)
    })
    real.authChangeResponse = null

    transitionToLocked(model, 'signout')
    model.auth = auth
    assertInvariants(model, real)
  }

  toString(): string {
    return `AuthChange(${this.kind})`
  }
}

const unlockCommandArb: fc.Arbitrary<GateCommand> = fc.record({
  outcome: fc.constantFrom<UnlockOutcome>('success', 'failure', 'mismatch'),
  passwordNonce: fc.nat({ max: 1_000_000 }),
  urlCount: fc.integer({ min: 0, max: 3 }),
}).map(({ outcome, passwordNonce, urlCount }) => new UnlockCommand(outcome, passwordNonce, urlCount))

const activityCommandArb: fc.Arbitrary<GateCommand> = fc.constantFrom<ActivityKind>(
  'keyboard',
  'pointer',
  'touch',
  'preview',
  'upload',
  'download',
  'search',
  'filter',
  'sort',
  'edit',
  'save',
).map((kind) => new ActivityCommand(kind))

const advanceClockCommandArb: fc.Arbitrary<GateCommand> = fc.oneof(
  fc.constantFrom(0, 1, 999, 1000, 60_000, FIVE_MINUTES_MS - 1, FIVE_MINUTES_MS, FIVE_MINUTES_MS + 1),
  fc.integer({ min: 0, max: FIVE_MINUTES_MS + 60_000 }),
).map((milliseconds) => new AdvanceClockCommand(milliseconds))

const advanceDeadlineCommandArb: fc.Arbitrary<GateCommand> = fc.constantFrom<DeadlineEdge>(
  'one-ms-before',
  'at-deadline',
  'one-ms-after',
).map((edge) => new AdvanceToDeadlineCommand(edge))

const visibilityCommandArb: fc.Arbitrary<GateCommand> = fc.constantFrom<'hidden' | 'visible'>(
  'hidden',
  'visible',
).map((visibility) => new VisibilityCommand(visibility))

const createUrlsCommandArb: fc.Arbitrary<GateCommand> = fc.integer({ min: 0, max: 4 })
  .map((count) => new CreateUrlsCommand(count))
const manualLockCommandArb: fc.Arbitrary<GateCommand> = fc.constant(null)
  .map(() => new ManualLockCommand())
const navigationCommandArb: fc.Arbitrary<GateCommand> = fc.constant(null)
  .map(() => new NavigationCommand())
const sessionClearCommandArb: fc.Arbitrary<GateCommand> = fc.constantFrom<SessionClearKind>('signout', 'expired')
  .map((kind) => new SessionClearCommand(kind))
const authChangeCommandArb: fc.Arbitrary<GateCommand> = fc.constantFrom<AuthChangeKind>('token', 'user')
  .map((kind) => new AuthChangeCommand(kind))

const commandSequenceArb = fc.commands<GateModel, GateReal, false>([
  unlockCommandArb,
  activityCommandArb,
  advanceClockCommandArb,
  advanceDeadlineCommandArb,
  visibilityCommandArb,
  createUrlsCommandArb,
  manualLockCommandArb,
  navigationCommandArb,
  sessionClearCommandArb,
  authChangeCommandArb,
], { maxCommands: 30 })

function createScenario(): { model: GateModel; real: GateReal } {
  vi.clearAllTimers()
  vi.setSystemTime(BASE_TIME_MS)
  fetchMock.mockClear()
  indexedDbOpen.mockClear()
  indexedDbDelete.mockClear()
  indexedDbDatabases.mockClear()
  consoleOutput.length = 0
  objectUrlSerial = 0
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(TOKEN_KEY, mainToken)
  localStorage.setItem(USER_KEY, JSON.stringify(mainUser))
  window.history.replaceState(null, '', '/life/private-vault')
  setVisibility('visible')

  const probe: GateProbe = {
    currentStatus: 'locked',
    cleanupCount: 0,
    events: [],
    protectedRequests: [],
    createdUrls: new Set<string>(),
    revocations: new Map<string, number>(),
    publications: [],
    awaitingPublication: null,
  }
  const real: GateReal = {
    probe,
    mounted: null,
    initialHref: window.location.href,
    forbiddenSecrets: new Set<string>(),
    verificationResponse: null,
    authChangeResponse: null,
  }
  const model: GateModel = {
    status: 'locked',
    error: null,
    lockReason: 'initial',
    now: BASE_TIME_MS,
    deadline: null,
    visibility: 'visible',
    auth: { token: mainToken, user: mainUser },
    authRevision: 0,
    unlockAttempt: 0,
    successfulUnlocks: 0,
    cleanupCount: 0,
    activeUrls: new Set<string>(),
    createdUrls: new Set<string>(),
    expectedRevocations: new Map<string, number>(),
  }

  activeReal = real
  mountHarness(real)
  assertInvariants(model, real)
  return { model, real }
}

function finalizeScenario(model: GateModel, real: GateReal): void {
  remountLocked(model, real, 'navigation')
  assertInvariants(model, real)
  unmountHarness(real)
  expect(vi.getTimerCount()).toBe(0)
}

describe('Property 12: Vault gate is a no-fetch, memory-only state machine with complete cleanup', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('indexedDB', {
      open: indexedDbOpen,
      deleteDatabase: indexedDbDelete,
      databases: indexedDbDatabases,
    })
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:vault-object-${++objectUrlSerial}`
      activeReal?.probe.createdUrls.add(url)
      return url
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      if (activeReal === null) return
      const current = activeReal.probe.revocations.get(url) ?? 0
      activeReal.probe.revocations.set(url, current + 1)
    })
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map(String).join(' '))
    })
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map(String).join(' '))
    })
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map(String).join(' '))
    })
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map(String).join(' '))
    })
    vi.spyOn(console, 'debug').mockImplementation((...args: unknown[]) => {
      consoleOutput.push(args.map(String).join(' '))
    })

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(requestUrl(input), 'http://localhost')
      if (url.pathname === '/api/auth/login') {
        if (activeReal?.verificationResponse !== null && activeReal?.verificationResponse !== undefined) {
          return activeReal.verificationResponse
        }
        if (activeReal?.authChangeResponse !== null && activeReal?.authChangeResponse !== undefined) {
          return Promise.resolve(activeReal.authChangeResponse)
        }
        throw new Error('Unexpected authentication request')
      }
      if (activeReal === null) throw new Error('Protected request without an active model')
      if (url.pathname === '/api/records/vault_item') {
        activeReal.probe.protectedRequests.push({
          kind: 'records',
          status: activeReal.probe.currentStatus,
          body: init?.body,
        })
        return Promise.resolve(jsonResponse(200, []))
      }
      if (url.pathname === '/api/files' && url.searchParams.get('purpose') === 'vault') {
        activeReal.probe.protectedRequests.push({
          kind: 'metadata',
          status: activeReal.probe.currentStatus,
          body: init?.body,
        })
        return Promise.resolve(jsonResponse(200, []))
      }
      throw new Error(`Unexpected request: ${requestUrl(input)}`)
    })
  })

  afterEach(() => {
    activeReal?.mounted?.unmount()
    activeReal = null
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('preserves every gate, deadline, cleanup, revocation, remount, and persistence invariant after every command', async () => {
    await fc.assert(
      fc.asyncProperty(commandSequenceArb, async (commands) => {
        const scenario = createScenario()
        let finalized = false
        try {
          await fc.asyncModelRun(() => scenario, commands)
          finalizeScenario(scenario.model, scenario.real)
          finalized = true
        } finally {
          if (!finalized) unmountHarness(scenario.real)
          activeReal = null
          vi.clearAllTimers()
        }
      }),
      { numRuns: 100, seed: 13_110_012 },
    )
  }, 60_000)
})
