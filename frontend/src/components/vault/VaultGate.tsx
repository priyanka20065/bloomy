import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type {
  VaultGate as VaultGateState,
  VaultLockReason,
} from '../../lib/hooks/useVaultGate'
import {
  VAULT_ACCESS_NOTICE,
  VAULT_GATE_NOTICE,
  VAULT_STORAGE_NOTICE,
} from '../../lib/vault'
import { Card } from '../ui/Card'

interface VaultGateProps {
  gate: VaultGateState
  email: string
}

const LOCK_STATUS: Record<VaultLockReason, string> = {
  initial: 'Vault locked.',
  manual: 'Vault locked.',
  idle: 'Vault locked after five minutes without activity.',
  hidden: 'Vault locked because this page was hidden.',
  navigation: 'Vault locked.',
  signout: 'Vault locked because your account session ended.',
  expired: 'Vault locked because your account session ended.',
}

/** Locked-only Vault view. It receives no Vault item or file data. */
export function VaultGate({ gate, email }: VaultGateProps) {
  const [password, setPassword] = useState('')
  const passwordRef = useRef<HTMLInputElement>(null)
  const accountHintId = useId()
  const errorId = useId()
  const verifying = gate.status === 'verifying'
  const status = verifying
    ? 'Verifying your account password…'
    : LOCK_STATUS[gate.lockReason]

  const clearPassword = useCallback(() => {
    setPassword('')
  }, [])

  useEffect(() => {
    if (gate.status === 'locked') passwordRef.current?.focus()
  }, [gate.status])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void gate.unlock(password, clearPassword).then((unlocked) => {
      if (!unlocked) passwordRef.current?.focus()
    })
  }

  const describedBy = gate.error
    ? `${accountHintId} ${errorId}`
    : accountHintId

  return (
    <div className="flex min-w-0 flex-col gap-space-lg">
      <div className="min-w-0">
        <h2 className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">
          Private Vault
        </h2>
      </div>

      <Card
        as="section"
        aria-label="Vault privacy check"
        className="mx-auto w-full min-w-0 max-w-2xl p-4 sm:p-6"
      >
        <div className="flex min-w-0 flex-col gap-space-lg">
          <div className="flex min-w-0 flex-col gap-space-sm font-body-md text-body-md text-on-surface-variant">
            <p>{VAULT_GATE_NOTICE}</p>
            <p>{VAULT_ACCESS_NOTICE}</p>
            <p>{VAULT_STORAGE_NOTICE}</p>
          </div>

          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="rounded-2xl bg-surface-container-low px-4 py-3 font-label-lg text-label-lg text-on-surface"
          >
            {status}
          </p>

          <form
            noValidate
            aria-busy={verifying || undefined}
            className="flex min-w-0 flex-col gap-space-md"
            onSubmit={submit}
          >
            <p id={accountHintId} className="min-w-0 break-words font-body-md text-body-md text-on-surface-variant">
              Enter the account password for{' '}
              <strong className="break-all font-semibold text-on-surface">{email}</strong>.
            </p>

            <div className="min-w-0">
              <label htmlFor="vault-password" className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
                Account password
              </label>
              <input
                ref={passwordRef}
                id="vault-password"
                type="password"
                autoComplete="current-password"
                required
                disabled={verifying}
                value={password}
                aria-describedby={describedBy}
                aria-invalid={gate.error ? true : undefined}
                onChange={(event) => setPassword(event.target.value)}
                className="h-[52px] w-full min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-70"
              />
              {gate.error && (
                <p
                  id={errorId}
                  role="alert"
                  className="mt-2 rounded-2xl bg-error-container px-4 py-3 font-body-md text-body-md text-on-error-container"
                >
                  {gate.error}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={verifying}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-white/60 bg-primary-container px-space-xl py-space-sm font-label-lg text-label-lg text-on-primary-container shadow-glow-sm transition-colors hover:bg-primary-fixed-dim focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60 motion-reduce:transition-none sm:w-auto sm:self-start"
            >
              {verifying ? 'Verifying…' : 'Unlock'}
            </button>
          </form>
        </div>
      </Card>
    </div>
  )
}
