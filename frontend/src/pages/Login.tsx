import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AuthShell } from './AuthShell'
import { PillButton } from '../components/ui/PillButton'
import { Spinner } from '../components/ui/States'
import { TextInput } from '../components/ui/TextInput'
import { useAuth } from '../lib/auth'
import { waitForServer, WAKE_NOTICE } from '../lib/serverWake'
import { validateEmail, type FieldErrors } from '../lib/validation'

export function Login() {
  const { login, token } = useAuth()
  const navigate = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [serverError, setServerError] = useState('')
  const [loading, setLoading] = useState(false)
  const [waking, setWaking] = useState(false)

  if (token && !loading) return <Navigate to={from} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: FieldErrors = {}
    const em = validateEmail(email)
    if (em) next.email = em
    if (!password) next.password = 'Please enter your password.'
    setErrors(next)
    setServerError('')
    if (Object.keys(next).length) return
    setLoading(true)
    try {
      await waitForServer(setWaking)
      await login(email.trim(), password)
      navigate(from, { replace: true })
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell headline="Welcome back" subtitle="Your bunny missed you. Sign in to continue.">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-space-md">
        {serverError && (
          <div role="alert" className="rounded-2xl bg-error-container px-4 py-3 font-body-md text-body-md text-on-error-container">
            {serverError}
          </div>
        )}
        <p role="status" aria-live="polite" className={waking ? 'font-body-md text-body-md text-on-surface-variant' : 'sr-only'}>
          {waking ? WAKE_NOTICE : ''}
        </p>
        <TextInput label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} placeholder="you@example.com" />
        <TextInput label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <PillButton type="submit" fullWidth disabled={loading}>
          {loading ? <Spinner className="h-4 w-4" /> : 'Sign in'}
        </PillButton>
        <p className="text-center font-body-md text-body-md text-on-surface-variant">
          New here?{' '}
          <Link to="/register" className="font-semibold text-primary underline">
            Create your account
          </Link>
        </p>
      </form>
    </AuthShell>
  )
}

