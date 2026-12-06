import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState, type FormEvent } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CareDialog } from '../components/care/CareDialog'

describe('CareDialog accessibility behavior', () => {
  it('gives an explicit initial-focus ref priority over fields and marked targets', () => {
    function RefFocusDialog() {
      const preferred = useRef<HTMLInputElement>(null)
      return (
        <CareDialog title="Edit item" onClose={vi.fn()} initialFocusRef={preferred}>
          <input aria-label="First field" />
          <button type="button" data-care-dialog-initial-focus>
            Marked target
          </button>
          <input ref={preferred} aria-label="Preferred field" />
        </CareDialog>
      )
    }

    render(<RefFocusDialog />)

    expect(screen.getByLabelText('Preferred field')).toHaveFocus()
  })

  it('gives a marked initial-focus target priority over an earlier ordinary field', () => {
    render(
      <CareDialog title="Review item" onClose={vi.fn()} showCloseButton={false}>
        <input aria-label="Earlier field" />
        <button type="button" data-care-dialog-initial-focus>
          Review choice
        </button>
      </CareDialog>,
    )

    expect(screen.getByRole('button', { name: 'Review choice' })).toHaveFocus()
  })

  it('contains forward and backward Tab movement within enabled dialog controls', async () => {
    const user = userEvent.setup()
    render(
      <CareDialog
        title="Edit item"
        onClose={vi.fn()}
        showCloseButton={false}
        actions={
          <>
            <button type="button" disabled>
              Unavailable action
            </button>
            <button type="button">Last action</button>
          </>
        }
      >
        <input aria-label="First control" />
        <button type="button">Middle control</button>
      </CareDialog>,
    )

    const first = screen.getByLabelText('First control')
    const last = screen.getByRole('button', { name: 'Last action' })
    expect(first).toHaveFocus()

    await user.tab({ shift: true })
    expect(last).toHaveFocus()

    await user.tab()
    expect(first).toHaveFocus()
  })

  it('closes on safe Escape and restores focus to the keyboard opener', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()

    function DismissibleDialog() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open editor
          </button>
          {open && (
            <CareDialog
              title="Edit item"
              onClose={() => {
                onClose()
                setOpen(false)
              }}
            >
              <input aria-label="Item name" />
            </CareDialog>
          )}
        </>
      )
    }

    render(<DismissibleDialog />)
    const opener = screen.getByRole('button', { name: 'Open editor' })

    await user.tab()
    expect(opener).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('Item name')).toHaveFocus()

    await user.keyboard('{Escape}')

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('blocks Escape and the close control while an operation is pending', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <CareDialog title="Saving item" onClose={onClose} pending>
        <input aria-label="Item name" />
      </CareDialog>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Saving item' })
    const close = screen.getByRole('button', { name: 'Close dialog' })
    expect(dialog).toHaveAttribute('aria-busy', 'true')
    expect(close).toBeDisabled()

    await user.keyboard('{Escape}')

    expect(onClose).not.toHaveBeenCalled()
    expect(dialog).toBeInTheDocument()
    expect(screen.getByLabelText('Item name')).toHaveFocus()
  })

  it('links its visible description and alert error to the dialog', () => {
    render(
      <CareDialog
        title="Edit medicine"
        description="Check the information before saving."
        error="The medicine could not be saved."
        onClose={vi.fn()}
      >
        <input aria-label="Medicine name" />
      </CareDialog>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Edit medicine' })
    const alert = screen.getByRole('alert')
    const describedBy = dialog.getAttribute('aria-describedby')?.split(' ') ?? []

    expect(dialog).toHaveAccessibleDescription(
      'Check the information before saving. The medicine could not be saved.',
    )
    expect(alert).toHaveTextContent('The medicine could not be saved.')
    expect(alert.id).not.toBe('')
    expect(describedBy).toContain(alert.id)
    expect(describedBy).toHaveLength(2)
  })

  it('completes a representative form by keyboard and announces its result politely', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()

    function FormDialog() {
      const [status, setStatus] = useState<string>()
      const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        onSubmit({
          name: String(data.get('name')),
          active: data.get('active') === 'yes',
          note: String(data.get('note')),
        })
        setStatus('Medicine saved.')
      }

      return (
        <CareDialog
          title="Add medicine"
          description="Enter the routine information."
          onClose={vi.fn()}
          status={status}
          actions={
            <button type="submit" form="medicine-form">
              Save medicine
            </button>
          }
        >
          <form id="medicine-form" onSubmit={submit}>
            <label htmlFor="medicine-name">Name</label>
            <input id="medicine-name" name="name" required />
            <label>
              <input type="checkbox" name="active" value="yes" /> Active
            </label>
            <label htmlFor="medicine-note">Note</label>
            <textarea id="medicine-note" name="note" />
          </form>
        </CareDialog>
      )
    }

    render(<FormDialog />)
    const name = screen.getByLabelText('Name')
    expect(name).toHaveFocus()

    await user.keyboard('Vitamin D')
    await user.tab()
    const active = screen.getByRole('checkbox', { name: 'Active' })
    expect(active).toHaveFocus()
    await user.keyboard(' ')
    expect(active).toBeChecked()
    await user.tab()
    const note = screen.getByLabelText('Note')
    expect(note).toHaveFocus()
    await user.keyboard('With breakfast')
    await user.tab()
    const save = screen.getByRole('button', { name: 'Save medicine' })
    expect(save).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Vitamin D',
      active: true,
      note: 'With breakfast',
    })
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Medicine saved.')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveAttribute('aria-atomic', 'true')
    expect(save).toHaveFocus()
  })

  it('completes a confirmation dialog with the keyboard alone', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()

    function ConfirmationDialog() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Delete item
          </button>
          {open && (
            <CareDialog
              title="Delete this item?"
              description="This action cannot be undone."
              dialogRole="alertdialog"
              showCloseButton={false}
              onClose={() => setOpen(false)}
              actions={
                <>
                  <button type="button" onClick={() => setOpen(false)}>
                    Keep item
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onConfirm()
                      setOpen(false)
                    }}
                  >
                    Confirm delete
                  </button>
                </>
              }
            >
              <p>Delete the selected record.</p>
            </CareDialog>
          )}
        </>
      )
    }

    render(<ConfirmationDialog />)
    const opener = screen.getByRole('button', { name: 'Delete item' })

    await user.tab()
    await user.keyboard('{Enter}')
    const alertDialog = screen.getByRole('alertdialog', { name: 'Delete this item?' })
    expect(alertDialog).toHaveAccessibleDescription('This action cannot be undone.')
    expect(within(alertDialog).getByRole('heading', { name: 'Delete this item?' })).toHaveFocus()

    await user.tab()
    expect(screen.getByRole('button', { name: 'Keep item' })).toHaveFocus()
    await user.tab()
    const confirm = screen.getByRole('button', { name: 'Confirm delete' })
    expect(confirm).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('applies reduced-motion variants to the dialog shell and controls', () => {
    render(
      <CareDialog
        title="Motion-safe dialog"
        onClose={vi.fn()}
        actions={
          <>
            <a href="/later">Later</a>
            <button type="button">Save</button>
          </>
        }
      >
        <p>Dialog content</p>
      </CareDialog>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Motion-safe dialog' })
    const overlay = dialog.parentElement
    const close = screen.getByRole('button', { name: 'Close dialog' })
    const footer = screen.getByRole('button', { name: 'Save' }).closest('footer')

    expect(overlay).toHaveClass('motion-reduce:transition-none')
    expect(dialog).toHaveClass('motion-reduce:transform-none', 'motion-reduce:transition-none')
    expect(close).toHaveClass('motion-reduce:transform-none', 'motion-reduce:transition-none')
    expect(footer).toHaveClass(
      'motion-reduce:[&_a]:transition-none',
      'motion-reduce:[&_button]:transform-none',
      'motion-reduce:[&_button]:transition-none',
    )
  })
})
