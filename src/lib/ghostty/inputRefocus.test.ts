// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GhosttyInputHandler } from './GhosttyInputHandler'

/**
 * Switching panes can leave the new pane's input box focused with a dead
 * input context (Enter works, letters vanish). The fix resets it with a blur
 * and a refocus a frame later, which must look to everyone else as if focus
 * never moved.
 */

function harness() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const handler = new GhosttyInputHandler(container, () => {})
  return { container, handler }
}

describe('resetForRefocus', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('marks its own blur and refocus, then clears the mark', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    const { handler } = harness()
    handler.focus()
    const seen: boolean[] = []
    handler.element.addEventListener('blur', () => seen.push(handler.refocusing))
    handler.element.addEventListener('focus', () => seen.push(handler.refocusing))

    handler.resetForRefocus()
    expect(document.activeElement).not.toBe(handler.element)
    vi.advanceTimersToNextFrame()

    expect(seen).toEqual([true, true])
    expect(handler.refocusing).toBe(false)
    expect(document.activeElement).toBe(handler.element)
  })

  it('reports a refocus that lost to something else as a real blur', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    const { container, handler } = harness()
    handler.focus()
    let failed = 0
    handler.onRefocusFailed = () => failed++

    handler.resetForRefocus()
    // The pane goes away in that frame, so the focus can't land.
    container.remove()
    vi.advanceTimersToNextFrame()

    expect(failed).toBe(1)
    expect(handler.refocusing).toBe(false)
  })
})

describe('describeState', () => {
  it('never records which characters were typed', () => {
    const { handler } = harness()
    handler.focus()
    handler.element.dispatchEvent(new KeyboardEvent('keydown', { key: 's' }))
    handler.element.dispatchEvent(
      new InputEvent('input', { inputType: 'insertText', data: 'secret' }),
    )
    handler.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    const dump = handler.describeState().join('\n')
    expect(dump).not.toContain('secret')
    expect(dump).toContain('keydown char')
    expect(dump).toContain('input insertText len=6')
    expect(dump).toContain('keydown Enter')
    expect(dump).toContain('hasFocus=true')
  })
})
