import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  CHAT_CONTEXT_NOTICE,
  CHAT_CONTEXT_NOTICE_TITLE,
  EMERGENCY_STATEMENT,
  PENDING_TEXT,
  SAFETY_NOTICE,
  UNAVAILABLE_TITLE,
} from '../../lib/companionCopy'
import type { ChatMessage, Conversation } from '../../lib/conversation'
import { ChatConversation, type ChatConversationProps } from './ChatConversation'

const AT = '2025-03-04T10:00:00.000Z'
const msg = (mid: string, role: ChatMessage['role'], text: string): ChatMessage => ({ mid, role, text, at: AT })
const USER = msg('00000000-0000-4000-8000-000000000001', 'user', 'Hello\nBunny')
const REPLY = msg('00000000-0000-4000-8000-000000000002', 'assistant', 'Hi! <b>bold</b>')
const convo = (id: string, title: string): Conversation => ({
  id, title, messages: [USER], archived: false, clientId: null, date: null, createdAt: AT, updatedAt: AT,
})

const setup = (overrides: Partial<ChatConversationProps> = {}) => {
  const props: ChatConversationProps = {
    messages: [],
    conversations: [],
    activeId: null,
    available: true,
    pending: false,
    error: null,
    onSend: vi.fn(async () => true),
    onRetry: vi.fn(),
    onOpen: vi.fn(),
    onNew: vi.fn(),
    ...overrides,
  }
  const view = render(<ChatConversation {...props} />)
  return { props, view, user: userEvent.setup() }
}
const items = () => within(screen.getByRole('region', { name: 'Messages' })).queryAllByRole('listitem')
const composer = () => screen.getByRole('textbox', { name: 'Message Bunny' })

describe('ChatConversation', () => {
  it('renders each message by role as plain text with line breaks kept', () => {
    setup({ messages: [USER, REPLY] })
    const [mine, theirs] = items()
    expect(mine).toHaveTextContent(/You said\s*Hello\s*Bunny/)
    expect(mine.querySelector('p')?.textContent).toBe('Hello\nBunny')
    expect(theirs).toHaveTextContent(/Bunny said\s*Hi! <b>bold<\/b>/)
    expect(theirs.querySelector('b')).toBeNull()
  })

  it('is reachable by Tab and sends trimmed text on Enter, keeping Shift+Enter as a new line', async () => {
    const { props, user } = setup()
    for (let i = 0; i < 6 && document.activeElement !== composer(); i++) await user.tab()
    expect(composer()).toHaveFocus()
    await user.keyboard('  first{Shift>}{Enter}{/Shift}line  ')
    expect(props.onSend).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(props.onSend).toHaveBeenCalledWith('first\nline')
    expect(composer()).toHaveValue('')
    expect(composer()).toHaveFocus()
    expect(screen.getByText('0 / 4000')).toBeInTheDocument()
  })

  it('shows the unavailable state, blocks sending, keeps the text, and renders no reply beyond props', async () => {
    const { props, user } = setup({ available: false, messages: [USER] })
    expect(screen.getByRole('heading', { name: UNAVAILABLE_TITLE })).toBeInTheDocument()
    await user.type(composer(), 'Are you there?{Enter}')
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(props.onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
    expect(composer()).toHaveValue('Are you there?')
    expect(items()).toHaveLength(1)
    expect(screen.queryByText(/Bunny said/)).toBeNull()
  })

  it('keeps the text when the hook reports ai_disabled after an available status', async () => {
    const onSend = vi.fn(async () => false)
    const { view, props, user } = setup({ onSend })
    await user.type(composer(), 'Hello{Enter}')
    view.rerender(<ChatConversation {...props} unavailable />)
    expect(composer()).toHaveValue('Hello')
    expect(screen.getByRole('status')).toHaveTextContent(UNAVAILABLE_TITLE)
  })

  it('shows a polite pending status, blocks duplicates, then announces the appended reply', async () => {
    const { view, props, user } = setup({ messages: [USER], pending: true })
    expect(screen.getByRole('status')).toHaveTextContent(PENDING_TEXT)
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite')
    await user.type(composer(), 'again{Enter}')
    expect(props.onSend).not.toHaveBeenCalled()
    view.rerender(<ChatConversation {...props} pending={false} messages={[USER, REPLY]} />)
    expect(screen.getByRole('status')).toHaveTextContent('Bunny replied: Hi! <b>bold</b>')
  })

  it('shows a quiet error with a retry that calls onRetry', async () => {
    const { props, user } = setup({ messages: [USER], error: 'Bunny could not reply. Please try again.' })
    expect(screen.getByRole('status')).toHaveTextContent('Bunny could not reply.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
    expect(items()).toHaveLength(1)
  })

  it('shows the safety notice with the emergency statement', () => {
    setup()
    expect(screen.getByText(SAFETY_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(EMERGENCY_STATEMENT)).toBeInTheDocument()
    expect(SAFETY_NOTICE).toMatch(/not a clinician/)
    expect(EMERGENCY_STATEMENT).toMatch(/local emergency services/)
    expect(screen.getByRole('complementary', { name: CHAT_CONTEXT_NOTICE_TITLE })).toHaveTextContent(CHAT_CONTEXT_NOTICE)
  })

  it('opens a previous conversation and starts a new one', async () => {
    const a = convo('a1', 'Morning walk')
    const b = convo('b2', 'Sleep thoughts')
    const { props, user } = setup({ conversations: [a, b], activeId: 'a1' })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Conversation' }), 'Sleep thoughts')
    expect(props.onOpen).toHaveBeenCalledWith('b2')
    await user.click(screen.getByRole('button', { name: 'New chat' }))
    expect(props.onNew).toHaveBeenCalledTimes(1)
  })
})
