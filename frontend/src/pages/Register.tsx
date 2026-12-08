import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { AuthShell } from './AuthShell'
import { PillButton } from '../components/ui/PillButton'
import { Spinner } from '../components/ui/States'
import { TextInput } from '../components/ui/TextInput'
import { useAuth } from '../lib/auth'
import { waitForServer, WAKE_NOTICE } from '../lib/serverWake'
import { validateEmail, validatePassword, type FieldErrors } from '../lib/validation'

export function Register() {
  const { register, token } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [serverError, setServerError] = useState('')
  const [loading, setLoading] = useState(false)
  const [waking, setWaking] = useState(false)

  if (token && !loading) return <Navigate to="/" replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: FieldErrors = {}
    if (!name.trim()) next.name = 'Please tell us your name.'
    const em = validateEmail(email)
    if (em) next.email = em
    const pw = validatePassword(password)
    if (pw) next.password = pw
    setErrors(next)
    setServerError('')
    if (Object.keys(next).length) return
    setLoading(true)
    try {
      await waitForServer(setWaking)
      await register(name.trim(), email.trim(), password)
      navigate('/', { replace: true })
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell headline="Let's begin your bloom" subtitle="Create your private space. It only takes a moment.">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-space-md">
        {serverError && (
          <div role="alert" className="rounded-2xl bg-error-container px-4 py-3 font-body-md text-body-md text-on-error-container">
            {serverError}
          </div>
        )}
        <p role="status" aria-live="polite" className={waking ? 'font-body-md text-body-md text-on-surface-variant' : 'sr-only'}>
          {waking ? WAKE_NOTICE : ''}
        </p>
        <TextInput label="Name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <TextInput label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} placeholder="you@example.com" />
        <TextInput label="Password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <PillButton type="submit" fullWidth disabled={loading}>
          {loading ? <Spinner className="h-4 w-4" /> : 'Create account'}
        </PillButton>
        <p className="text-center font-body-md text-body-md text-on-surface-variant">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-primary underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  )
}
