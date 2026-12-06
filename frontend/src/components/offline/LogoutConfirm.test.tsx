import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LogoutConfirm } from './LogoutConfirm'

describe('LogoutConfirm', () => {
  it('states the waiting count with correct singular and plural wording', () => {
    const { rerender } = render(<LogoutConfirm count={3} open onConfirm={vi.fn()} onCancel={vi.fn()} />)
    const dialog = screen.getByRole('alertdialog', { name: 'Sign out and delete waiting logs?' })
    expect(dialog).toHaveAccessibleDescription(
      "3 logs are waiting to sync on this device. If you sign out now, they will be deleted from this device and won't be saved.",
    )

    rerender(<LogoutConfirm count={1} open onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
      "1 log is waiting to sync on this device. If you sign out now, it will be deleted from this device and won't be saved.",
    )

    rerender(<LogoutConfirm count={1} open={false} onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('calls onConfirm only from the confirm control and not while pending', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const { rerender } = render(<LogoutConfirm count={2} open onConfirm={onConfirm} onCancel={onCancel} />)

    await user.click(screen.getByRole('button', { name: 'Sign out and delete' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()

    rerender(<LogoutConfirm count={2} open pending onConfirm={onConfirm} onCancel={onCancel} />)
    await user.click(screen.getByRole('button', { name: 'Sign out and delete' }))
    await user.keyboard('{Escape}')
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('calls onCancel from the cancel control and from Escape', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<LogoutConfirm count={2} open onConfirm={onConfirm} onCancel={onCancel} />)

    await user.click(screen.getByRole('button', { name: 'Keep me signed in' }))
    expect(onCancel).toHaveBeenCalledTimes(1)

    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('starts focus on cancel, contains Tab, and restores focus to the opener', async () => {
    const user = userEvent.setup()

    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Log out
          </button>
          <LogoutConfirm count={4} open={open} onConfirm={vi.fn()} onCancel={() => setOpen(false)} />
        </>
      )
    }

    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Log out' })
    await user.click(opener)

    const cancel = screen.getByRole('button', { name: 'Keep me signed in' })
    const confirm = screen.getByRole('button', { name: 'Sign out and delete' })
    expect(cancel).toHaveFocus()

    await user.tab()
    expect(confirm).toHaveFocus()
    await user.tab()
    expect(cancel).toHaveFocus()
    await user.tab({ shift: true })
    expect(confirm).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })
})
