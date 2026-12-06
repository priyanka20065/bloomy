/** Update_Prompt: waiting-update appearance, keyboard Reload, polite live region, motion, width, and target size (Req 19.1, 19.2, 19.4, 19.5, 27.14). */
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UPDATE_PROMPT_COPY, UpdatePrompt } from '../components/offline/UpdatePrompt'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

/** A controllable update source matching the `subscribe` prop contract (current state delivered immediately). */
function updateSource(initial = false) {
  let available = initial
  const listeners = new Set<(available: boolean) => void>()
  const unsubscribe = vi.fn()
  const subscribe = vi.fn((cb: (available: boolean) => void) => {
    listeners.add(cb)
    cb(available)
    return () => {
      unsubscribe()
      listeners.delete(cb)
    }
  })
  const push = (value: boolean) => {
    available = value
    act(() => { listeners.forEach((cb) => cb(value)) })
  }
  return { subscribe, unsubscribe, push, listeners }
}

function renderPrompt(source = updateSource(), apply: () => void = vi.fn()) {
  const view = render(<UpdatePrompt subscribe={source.subscribe} apply={apply} />)
  const region = view.container.querySelector<HTMLElement>('[role="status"]')!
  return { ...view, region, source, apply }
}

/** Text a screen reader reads: everything except `aria-hidden` subtrees (the decorative icon). */
function spokenText(root: Element): string {
  const clone = root.cloneNode(true) as Element
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
  return clone.textContent ?? ''
}

const tokens = (element: Element): string[] => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
const describeElement = (element: Element): string => element.outerHTML.slice(0, 160)
/** Any animation or transition class, guarded or not: the prompt is meant to have no motion at all. */
const isMotion = (token: string): boolean => {
  const base = token.slice(token.lastIndexOf(':') + 1)
  return (base.startsWith('animate-') && base !== 'animate-none') || (base.startsWith('transition') && base !== 'transition-none')
}

/** Unprefixed widths, or inline pixel widths, wider than `viewport`, which would force horizontal scrolling. */
function wideElements(root: Element, viewport: number): string[] {
  return [root, ...root.querySelectorAll('*')]
    .filter((element) => {
      const style = (element as HTMLElement).style
      const inline = [style.width, style.minWidth].some((value) => /^\d+px$/.test(value) && parseInt(value, 10) > viewport)
      return inline || tokens(element).some((token) => {
        if (['w-screen', 'w-max', 'min-w-max', 'whitespace-nowrap', 'truncate'].includes(token)) return true
        const px = /^(?:min-)?w-\[(\d+)px\]$/.exec(token)
        if (px) return Number(px[1]) > viewport
        const scale = /^(?:min-)?w-(\d+)$/.exec(token)
        return scale !== null && Number(scale[1]) * 4 > viewport
      })
    })
    .map(describeElement)
}

const initialWidth = window.innerWidth
function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  act(() => { window.dispatchEvent(new Event('resize')) })
}

let media: ControlledMediaQueryList | null = null

afterEach(() => {
  cleanup()
  media?.restore()
  media = null
  setViewportWidth(initialWidth)
})

describe('Update_Prompt visibility (Requirement 19.1)', () => {
  it('shows nothing while no update is waiting', () => {
    const { region, source } = renderPrompt()
    expect(source.subscribe).toHaveBeenCalledTimes(1)
    expect(region).toBeEmptyDOMElement()
    expect(screen.queryByTestId('update-prompt')).toBeNull()
    expect(screen.queryByRole('button', { name: UPDATE_PROMPT_COPY.reload })).toBeNull()
  })

  it('appears with the Generated_Copy when a waiting update is pushed through subscribe', () => {
    const { region, source } = renderPrompt()
    source.push(true)

    const prompt = screen.getByTestId('update-prompt')
    expect(region.contains(prompt)).toBe(true)
    expect(prompt).toHaveTextContent(UPDATE_PROMPT_COPY.text)
    expect(screen.getByRole('button', { name: UPDATE_PROMPT_COPY.reload })).toBeInTheDocument()
    expect(UPDATE_PROMPT_COPY).toEqual({ text: 'Update available', reload: 'Reload' })

    source.push(false)
    expect(region).toBeEmptyDOMElement()
  })

  it('shows immediately when an update is already waiting at mount', () => {
    renderPrompt(updateSource(true))
    expect(screen.getByTestId('update-prompt')).toHaveTextContent(UPDATE_PROMPT_COPY.text)
  })
})

describe('Keyboard activation (Requirement 19.2)', () => {
  it('calls apply once on Enter and once on Space from the focused Reload button', async () => {
    const user = userEvent.setup()
    const apply = vi.fn()
    renderPrompt(updateSource(true), apply)
    const button = screen.getByRole('button', { name: UPDATE_PROMPT_COPY.reload })
    expect(button).toHaveAttribute('type', 'button')

    button.focus()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(apply).toHaveBeenCalledTimes(1)

    expect(button).toHaveFocus()
    await user.keyboard(' ')
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('reaches the Reload button with Tab', async () => {
    const user = userEvent.setup()
    const apply = vi.fn()
    renderPrompt(updateSource(true), apply)
    await user.tab()
    expect(screen.getByRole('button', { name: UPDATE_PROMPT_COPY.reload })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(apply).toHaveBeenCalledTimes(1)
  })
})

describe('Live region (Requirement 19.4)', () => {
  it('keeps one polite, atomic status region mounted before and after the update appears', () => {
    const { container, region, source } = renderPrompt()
    const check = () => {
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
      expect(region.isConnected).toBe(true)
      expect(region).toHaveAttribute('aria-live', 'polite')
      expect(region).toHaveAttribute('aria-atomic', 'true')
      expect(container.querySelector('[aria-live="assertive"], [role="alert"], [role="dialog"]')).toBeNull()
    }
    check()
    source.push(true)
    check()
    // textContent joins the <p> and <button> without a separator; only the fixed copy is spoken.
    expect(spokenText(region)).toBe(`${UPDATE_PROMPT_COPY.text}${UPDATE_PROMPT_COPY.reload}`)
    source.push(false)
    check()
  })

  it('unsubscribes from the update source on unmount', () => {
    const { unmount, source } = renderPrompt()
    expect(source.listeners.size).toBe(1)
    expect(source.unsubscribe).not.toHaveBeenCalled()
    unmount()
    expect(source.unsubscribe).toHaveBeenCalledTimes(1)
    expect(source.listeners.size).toBe(0)
  })
})

describe('Reduced_Motion, width, and target size (Requirements 19.5, 27.14)', () => {
  it('has no animation or transition classes under Reduced_Motion, hidden or shown', () => {
    media = mockMatchMedia(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    const { container, source } = renderPrompt()
    const moving = () => [...container.querySelectorAll('*')].filter((element) => tokens(element).some(isMotion)).map(describeElement)
    expect(moving()).toEqual([])
    source.push(true)
    expect(screen.getByTestId('update-prompt')).toBeInTheDocument()
    expect(moving()).toEqual([])
  })

  it.each([320, 1920])('wraps without horizontal overflow at %i px', (width) => {
    setViewportWidth(width)
    expect(window.innerWidth).toBe(width)
    const { region } = renderPrompt(updateSource(true))

    // jsdom has no layout engine, so scrollWidth cannot reveal overflow; check the structural classes instead.
    expect(wideElements(region, width)).toEqual([])
    expect(region).toHaveClass('min-w-0')
    const prompt = screen.getByTestId('update-prompt')
    expect(prompt).toHaveClass('flex', 'flex-wrap', 'w-full', 'min-w-0')
    const text = prompt.querySelector('p')!
    expect(text).toHaveClass('min-w-0', 'flex-1', 'break-words')
    expect(text).toHaveTextContent(UPDATE_PROMPT_COPY.text)
  })

  it('gives the Reload button a 44 px minimum target', () => {
    renderPrompt(updateSource(true))
    expect(screen.getByRole('button', { name: UPDATE_PROMPT_COPY.reload })).toHaveClass('min-h-11', 'min-w-11')
  })
})
