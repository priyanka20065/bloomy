import { VaultGate } from '../components/vault/VaultGate'
import { VaultUnlocked } from '../components/vault/VaultUnlocked'
import { useAuth } from '../lib/auth'
import { useVaultGate } from '../lib/hooks/useVaultGate'

/**
 * `/life/private-vault`. The page owns the privacy gate for its whole lifetime. While the gate is
 * locked or verifying only the gate renders; the protected subtree, and `useVault` inside it,
 * mounts only after successful verification and unmounts at every lock.
 */
export function PrivateVault() {
  const gate = useVaultGate()
  const { user } = useAuth()

  if (gate.status !== 'unlocked') {
    return <VaultGate gate={gate} email={user?.email ?? ''} />
  }

  return <VaultUnlocked gate={gate} />
}
