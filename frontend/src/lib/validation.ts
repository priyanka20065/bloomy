export type FieldErrors = Partial<Record<'name' | 'email' | 'password', string>>

export function validateEmail(email: string): string | undefined {
  if (!email.trim()) return 'Please enter your email.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'That email address does not look right.'
}

export function validatePassword(password: string): string | undefined {
  if (password.length < 8) return 'Password must be at least 8 characters.'
}
