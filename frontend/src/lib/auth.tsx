import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { api, ApiError, clearSession, getToken, TOKEN_KEY, USER_KEY } from './api'
import { unsubscribePush } from './reminders/push'
import { parseProfile, type BloomlyProfile } from './profile'
import { isGatewayError, wakeServer } from './serverWake'

export { subscribeSessionClear, type SessionClearListener, type SessionClearReason } from './api'

export interface User {
  id: string
  email: string
  name: string
  profile: Record<string, unknown> | null
}

interface AuthResponse {
  token: string
  user: User
}

/** Verifies the current user's password without replacing or persisting the active session token. */
export async function verifyCurrentPassword(email: string, password: string, expectedUserId: string): Promise<void> {
  const { user } = await api<AuthResponse>('/auth/login', {
    method: 'POST',
    body: { email, password },
  })
  if (user?.id !== expectedUserId) throw new ApiError(401, 'Incorrect email or password')
}

interface AuthContextValue {
  user: User | null
  token: string | null
  login: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => void
  /** Reloads the user from `GET /api/me`, stores it and returns it. */
  refreshMe: () => Promise<User>
  /** Shallow-merges into the profile on the server (null removes a key) and updates the stored user. */
  patchProfile: (partial: Record<string, unknown>) => Promise<User>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function readUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(getToken)
  const [user, setUser] = useState<User | null>(readUser)

  const store = useCallback((res: AuthResponse) => {
    localStorage.setItem(TOKEN_KEY, res.token)
    localStorage.setItem(USER_KEY, JSON.stringify(res.user))
    setToken(res.token)
    setUser(res.user)
  }, [])

  // Login is safe to repeat, so a gateway error (server still waking) is retried once after the wait.
  const requestLogin = useCallback(async (email: string, password: string): Promise<AuthResponse> => {
    const attempt = () => api<AuthResponse>('/auth/login', { method: 'POST', body: { email, password } })
    try {
      return await attempt()
    } catch (err) {
      if (!(err instanceof ApiError) || !isGatewayError(err.status)) throw err
      await wakeServer()
      return attempt()
    }
  }, [])

  const login = useCallback(
    async (email: string, password: string) => store(await requestLogin(email, password)),
    [store, requestLogin],
  )

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      const attempt = () => api<AuthResponse>('/auth/register', { method: 'POST', body: { name, email, password } })
      let res: AuthResponse
      try {
        res = await attempt()
      } catch (err) {
        if (!(err instanceof ApiError) || !isGatewayError(err.status)) throw err
        // The gateway gave up, but the account may have been created. Check by signing in before resending.
        await wakeServer()
        try {
          res = await api<AuthResponse>('/auth/login', { method: 'POST', body: { email, password } })
        } catch {
          res = await attempt()
        }
      }
      store(res)
    },
    [store],
  )

  const logout = useCallback(() => {
    // Started before the session is cleared so the server calls still carry the token; silent without push.
    void unsubscribePush()
    clearSession('signout')
    setToken(null)
    setUser(null)
  }, [])

  const refreshMe = useCallback(async () => {
    const me = await api<User>('/me')
    localStorage.setItem(USER_KEY, JSON.stringify(me))
    setUser(me)
    return me
  }, [])

  const patchProfile = useCallback(async (partial: Record<string, unknown>) => {
    const me = await api<User>('/me/profile', { method: 'PATCH', body: partial })
    localStorage.setItem(USER_KEY, JSON.stringify(me))
    setUser(me)
    return me
  }, [])

  const value = useMemo(
    () => ({ user, token, login, register, logout, refreshMe, patchProfile }),
    [user, token, login, register, logout, refreshMe, patchProfile],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

export function useProfile(): { profile: BloomlyProfile; patchProfile: AuthContextValue['patchProfile'] } {
  const { user, patchProfile } = useAuth()
  const profile = useMemo(() => parseProfile(user?.profile), [user])
  return { profile, patchProfile }
}

/** The signed-in user's parsed profile, or an empty profile outside AuthProvider. Never throws. */
export function useOptionalProfile(): BloomlyProfile {
  const user = useContext(AuthContext)?.user ?? null
  return useMemo(() => parseProfile(user?.profile), [user])
}

/**
 * Returns the authenticated profile patch function only after a current user is available.
 * Read-only hooks can still mount outside AuthProvider in isolated tests without issuing writes.
 */
export function useOptionalProfilePatch(): AuthContextValue['patchProfile'] | null {
  const context = useContext(AuthContext)
  return context?.user ? context.patchProfile : null
}

/** Sends signed-out visitors to /login and, unless `allowIncomplete`, unfinished onboarding to /onboarding. */
export function ProtectedRoute({ children, allowIncomplete = false }: { children: ReactNode; allowIncomplete?: boolean }) {
  const { token, user, refreshMe } = useAuth()
  const location = useLocation()
  const missingUser = !!token && !user
  useEffect(() => {
    if (missingUser) refreshMe().catch(() => undefined)
  }, [missingUser, refreshMe])
  if (!token) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (!user) return <p role="status" className="p-8 text-center font-body-md text-on-surface-variant">Gathering your petals…</p>
  if (!allowIncomplete && parseProfile(user.profile).onboardingCompleted !== true) return <Navigate to="/onboarding" replace />
  return <>{children}</>
}