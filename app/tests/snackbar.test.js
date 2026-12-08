// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { showSnack, hideSnack, SNACK_MS } from '../src/ui/snackbar.js'

afterEach(() => { hideSnack(); vi.useRealTimers(); document.body.innerHTML = '' })

describe('snackbar', () => {
  it('shows the message as a status and runs the action once on tap', () => {
    const fn = vi.fn()
    const el = showSnack('2 capi spostati a casa', { action: 'Annulla', onAction: fn })
    expect(el.getAttribute('role')).toBe('status')
    expect(el.querySelector('.msg').textContent).toBe('2 capi spostati a casa')
    el.querySelector('.snack-act').click()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(el.classList.contains('out')).toBe(true)
  })

  it('goes away by itself, and a new one replaces the old', () => {
    vi.useFakeTimers()
    const a = showSnack('a', { action: 'x', onAction: () => {} })
    const b = showSnack('b')
    expect(a.classList.contains('out')).toBe(true)
    expect(b.querySelector('.snack-act')).toBeNull()
    vi.advanceTimersByTime(SNACK_MS + 400)
    expect(document.querySelector('.snack')).toBeNull()
  })

  it('escapes the message', () => {
    const el = showSnack('<b>x</b>')
    expect(el.querySelector('b')).toBeNull()
  })
})
