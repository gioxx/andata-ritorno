// Short-lived message at the bottom with one action ("Annulla"), in place of a "Sei sicuro?" asked
// before. One at a time: a new one replaces the old, whose action is then no longer offered.
import { esc } from './esc.js'

export const SNACK_MS = 5000

let current = null

/** Remove the snackbar on screen, if any. */
export function hideSnack() {
  if (!current) return
  const { el, timer } = current
  current = null
  clearTimeout(timer)
  el.classList.add('out')
  // The exit transition, then out of the DOM (at once when there is none: jsdom, reduced motion).
  const gone = () => el.remove()
  el.addEventListener('transitionend', gone, { once: true })
  setTimeout(gone, 300)
}

/**
 * @param {string} message
 * @param {{action?: string, onAction?: () => unknown, ms?: number}} [opts]
 * @returns {HTMLElement} the snackbar
 */
export function showSnack(message, { action, onAction, ms = SNACK_MS } = {}) {
  hideSnack()
  const el = document.createElement('div')
  el.className = 'snack'
  el.setAttribute('role', 'status')
  el.innerHTML = `<span class="msg">${esc(message)}</span>${action ? `<button type="button" class="snack-act">${esc(action)}</button>` : ''}`
  el.querySelector('.snack-act')?.addEventListener('click', () => {
    hideSnack()
    onAction?.()
  })
  document.body.append(el)
  // A finger or the keyboard on it keeps it up; leaving it starts the countdown again.
  const arm = () => { if (current?.el === el) { clearTimeout(current.timer); current.timer = setTimeout(hideSnack, ms) } }
  const hold = () => { if (current?.el === el) clearTimeout(current.timer) }
  el.addEventListener('pointerenter', hold)
  el.addEventListener('pointerleave', arm)
  el.addEventListener('focusin', hold)
  el.addEventListener('focusout', arm)
  current = { el, timer: setTimeout(hideSnack, ms) }
  return el
}
