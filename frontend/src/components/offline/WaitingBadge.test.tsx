import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { WAITING_TO_SYNC, WaitingBadge } from './WaitingBadge'

describe('WaitingBadge', () => {
  it('shows the Waiting to sync text', () => {
    render(<WaitingBadge />)
    expect(WAITING_TO_SYNC).toBe('Waiting to sync')
    expect(screen.getByText('Waiting to sync')).toBeVisible()
  })

  it('hides the decorative icon from assistive tech', () => {
    const { container } = render(<WaitingBadge className="ml-2" />)
    const icon = container.querySelector('.material-symbols-outlined')
    expect(icon).not.toBeNull()
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(container.firstElementChild).toHaveClass('ml-2')
  })
})
