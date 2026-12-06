import type { VaultGate } from '../../lib/hooks/useVaultGate'

/** Capture-phase handlers, so a child that stops propagation still counts as Vault_Activity. */
export interface VaultActivityHandlers {
  onKeyDownCapture(): void
  onPointerDownCapture(): void
  onTouchStartCapture(): void
  onClickCapture(): void
}

/**
 * Restarts the idle deadline for keyboard, pointer, touch, and click activity inside one Vault
 * surface. Click covers assistive-technology activation that sends no pointer or key event.
 */
export function vaultActivityHandlers(touch: VaultGate['touch']): VaultActivityHandlers {
  const record = (): void => touch()
  return {
    onKeyDownCapture: record,
    onPointerDownCapture: record,
    onTouchStartCapture: record,
    onClickCapture: record,
  }
}
