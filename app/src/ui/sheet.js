// On phones dialogs are bottom sheets (styles.css): drag one down by its top edge to close it.
// Touch events, not pointer events: a pointer gesture inside a scrollable dialog is taken over by
// the browser's scrolling (pointercancel), while a touchmove can be held with preventDefault.

/** Height of the grab area at the top of a sheet, where its handle is drawn. */
export const GRAB_PX = 44
/** Closed when dragged this far down, or flicked down faster than FLICK (px per ms). */
export const CLOSE_PX = 90
export const FLICK = 0.6

const isSheet = (d) => d instanceof HTMLDialogElement && d.open && d.id !== 'menu' && !d.classList.contains('busy')
const phone = () => window.matchMedia?.('(max-width: 600px)').matches ?? false

/**
 * What a released drag does.
 * @param {number} dy pixels moved down (negative: up) @param {number} ms duration of the drag
 * @returns {'close'|'back'}
 */
export function dragOutcome(dy, ms) {
  if (dy >= CLOSE_PX) return 'close'
  return dy > 20 && dy / Math.max(ms, 1) >= FLICK ? 'close' : 'back'
}

export function initSheets(doc = document) {
  let drag = null
  doc.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !phone()) return
    const d = e.target.closest?.('dialog')
    if (!isSheet(d)) return
    const y = e.touches[0].clientY
    // Only from the handle area, and only with the sheet scrolled to its top.
    if (y - d.getBoundingClientRect().top > GRAB_PX || d.scrollTop > 0) return
    if (e.target.closest('input, textarea, select')) return
    drag = { d, y0: y, t0: e.timeStamp, dy: 0 }
  }, { passive: true })
  doc.addEventListener('touchmove', (e) => {
    if (!drag) return
    drag.dy = Math.max(0, e.touches[0].clientY - drag.y0)
    if (drag.dy > 0) e.preventDefault() // the sheet moves, not the page
    drag.d.style.transition = 'none'
    drag.d.style.transform = `translateY(${drag.dy}px)`
  }, { passive: false })
  const end = (e) => {
    if (!drag) return
    const { d, dy, t0 } = drag
    drag = null
    d.style.transition = ''
    d.style.transform = ''
    if (dragOutcome(dy, e.timeStamp - t0) !== 'close') return
    // Like Esc and the back button: a 'cancel' handler may keep the dialog open.
    if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close()
  }
  doc.addEventListener('touchend', end)
  // Interrupted (a call, a system gesture): back in place, never closed.
  doc.addEventListener('touchcancel', (e) => { if (drag) drag.dy = 0; end(e) })
}
