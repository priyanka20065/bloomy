import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MEMORY_CONTEXT_NOTICE, MEMORY_PERSONAL_NOTE } from '../../lib/companionCopy'
import type { Memory } from '../../lib/memory'
import { MemoryCard, type MemoryCardProps } from './MemoryCard'
import { MemoryContextNotice } from './MemoryContextNotice'
import { MemoryDeleteDialog } from './MemoryDeleteDialog'
import { MemoryEditor } from './MemoryEditor'
import { MemorySearch } from './MemorySearch'

const memory = (overrides: Partial<Memory> = {}): Memory => ({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  date: null,
  clientId: null,
  createdAt: '2026-01-01T10:00:00Z',
  updatedAt: '2026-01-02T10:00:00Z',
  text: 'Tea before bed helps me relax',
  category: 'preference',
  tags: ['evening', 'calm'],
  pinned: false,
  archived: false,
  useAsContext: false,
  ...overrides,
})

const cardProps = (overrides: Partial<MemoryCardProps> = {}): MemoryCardProps => ({
  memory: memory(),
  onEdit: vi.fn(),
  onTogglePin: vi.fn(),
  onToggleArchive: vi.fn(),
  onToggleContext: vi.fn(),
  onRequestDelete: vi.fn(),
  ...overrides,
})

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')

describe('MemoryEditor', () => {
  it('validates fields with linked errors, defaults context off, and saves a trimmed draft', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(<MemoryEditor onSave={onSave} onCancel={vi.fn()} />)

    const text = screen.getByLabelText('What should Bloomly remember?')
    expect(text).toHaveFocus()
    expect(screen.getByRole('checkbox', { name: 'Use as context for Bunny' })).not.toBeChecked()
    expect(screen.getByText(MEMORY_PERSONAL_NOTE)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save memory' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(text).toHaveAttribute('aria-invalid', 'true')
    expect(describedText(text)).toContain('Write something to remember.')

    await user.type(text, '  Walk after lunch  ')
    expect(describedText(text)).toContain('16 of 1000 characters')
    const tags = screen.getByLabelText('Tags')
    await user.type(tags, `walk, ${'x'.repeat(31)}`)
    await user.click(screen.getByRole('button', { name: 'Save memory' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(tags).toHaveFocus()
    expect(describedText(tags)).toContain('Each tag can be at most 30 characters.')

    await user.clear(tags)
    await user.type(tags, 'walk, Walk , routine')
    await user.selectOptions(screen.getByLabelText('Category'), 'routine')
    await user.click(screen.getByRole('button', { name: 'Save memory' }))
    expect(onSave).toHaveBeenCalledWith({
      text: 'Walk after lunch',
      tags: ['walk', 'routine'],
      useAsContext: false,
      category: 'routine',
    })
  })

  it('keeps entered values and shows the error after a failed save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    const { rerender } = render(
      <MemoryEditor initialDraft={{ text: 'Saved draft', tags: ['a'] }} onSave={onSave} onCancel={vi.fn()} />,
    )
    const text = screen.getByLabelText('What should Bloomly remember?')
    expect(text).toHaveValue('Saved draft')
    await user.type(text, ' plus more')
    await user.click(screen.getByRole('checkbox', { name: 'Use as context for Bunny' }))

    rerender(
      <MemoryEditor
        initialDraft={{ text: 'Saved draft', tags: ['a'] }}
        error="We could not save this memory. Your text is still here. Try again."
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('We could not save this memory.')
    expect(text).toHaveValue('Saved draft plus more')
    expect(screen.getByLabelText('Tags')).toHaveValue('a')
    await user.click(screen.getByRole('button', { name: 'Try saving again' }))
    expect(onSave).toHaveBeenCalledWith({ text: 'Saved draft plus more', tags: ['a'], useAsContext: true })
  })
})

describe('MemoryCard', () => {
  it('renders verbatim text literally with category, tags, and context state', () => {
    const raw = '<b>bold?</b>\n  second line <script>x</script>'
    const { container } = render(<MemoryCard {...cardProps({ memory: memory({ text: raw }) })} />)
    const paragraph = container.querySelector('p.whitespace-pre-wrap')
    expect(paragraph?.textContent).toBe(raw)
    expect(container.querySelector('b, script')).toBeNull()
    expect(screen.getByText('Preference')).toBeInTheDocument()
    const tags = within(screen.getByRole('list', { name: 'Tags' })).getAllByRole('listitem')
    expect(tags.map((tag) => tag.textContent)).toEqual(['#evening', '#calm'])
    expect(screen.getByText('Not used as context')).toBeInTheDocument()
  })

  it('exposes toggle state with aria-pressed and calls each callback with the memory', async () => {
    const user = userEvent.setup()
    const props = cardProps({ memory: memory({ pinned: true, useAsContext: true }) })
    const { rerender } = render(<MemoryCard {...props} />)
    const pin = screen.getByRole('button', { name: /^Pin memory: Tea before bed/ })
    const context = screen.getByRole('button', { name: /^Use as context for Bunny: Tea/ })
    expect(pin).toHaveAttribute('aria-pressed', 'true')
    expect(context).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Pinned')).toBeInTheDocument()
    expect(screen.getByText('Used as context')).toBeInTheDocument()

    await user.click(pin)
    await user.click(context)
    await user.click(screen.getByRole('button', { name: /^Archive memory/ }))
    await user.click(screen.getByRole('button', { name: /^Edit memory/ }))
    await user.click(screen.getByRole('button', { name: /^Delete memory/ }))
    for (const callback of [props.onTogglePin, props.onToggleContext, props.onToggleArchive, props.onEdit, props.onRequestDelete]) {
      expect(callback).toHaveBeenCalledWith(props.memory)
    }

    rerender(<MemoryCard {...props} memory={memory({ archived: true })} busy />)
    expect(screen.getByText('Archived')).toBeInTheDocument()
    const restore = screen.getByRole('button', { name: /^Restore memory/ })
    expect(restore).toHaveAttribute('aria-disabled', 'true')
    await user.click(restore)
    expect(props.onToggleArchive).toHaveBeenCalledTimes(1)
  })
})

function DeleteHarness({ onConfirm }: { onConfirm(memory: Memory): void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open delete</button>
      {open && <MemoryDeleteDialog memory={memory()} onConfirm={onConfirm} onCancel={() => setOpen(false)} />}
    </>
  )
}

describe('MemoryDeleteDialog', () => {
  it('requires explicit confirmation, contains focus, and restores focus on cancel', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(<DeleteHarness onConfirm={onConfirm} />)
    const opener = screen.getByRole('button', { name: 'Open delete' })
    await user.click(opener)

    const dialog = screen.getByRole('alertdialog', { name: 'Delete this memory?' })
    const keep = within(dialog).getByRole('button', { name: 'Keep memory' })
    const confirm = within(dialog).getByRole('button', { name: 'Delete memory' })
    const close = within(dialog).getByRole('button', { name: 'Close without deleting' })
    expect(keep).toHaveFocus()
    await user.tab()
    expect(confirm).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(confirm).toHaveFocus()

    await user.click(keep)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(opener).toHaveFocus()

    await user.click(opener)
    await user.click(screen.getByRole('button', { name: 'Delete memory' }))
    expect(onConfirm).toHaveBeenCalledWith(memory())
  })
})

describe('MemorySearch and MemoryContextNotice', () => {
  it('labels the search field and reports changes', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MemorySearch value="" onChange={onChange} resultCount={0} />)
    const input = screen.getByRole('searchbox', { name: 'Search memories' })
    expect(describedText(input)).toContain('Matches memory text and tags.')
    await user.type(input, 't')
    expect(onChange).toHaveBeenCalledWith('t')
  })

  it('states that only included memories may be sent and only with the user action', () => {
    render(<MemoryContextNotice />)
    const notice = screen.getByRole('complementary', { name: 'What Bunny can see' })
    expect(notice).toHaveTextContent(MEMORY_CONTEXT_NOTICE)
    expect(notice).toHaveTextContent(/Nothing is sent without your action/)
    expect(notice).toHaveTextContent(MEMORY_PERSONAL_NOTE)
  })
})
