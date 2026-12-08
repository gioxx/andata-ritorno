// Answer the in-app alert / confirm dialog (src/ui/ask.js) the way a user would.
import { vi } from 'vitest'

/**
 * Waits for the open question, taps its main button (ok = true) or its cancel button, and
 * returns the message it showed.
 */
export async function answerAsk(ok = true) {
  const d = await vi.waitFor(() => {
    const el = document.querySelector('dialog.ask[open]')
    if (!el) throw new Error('no in-app dialog open')
    return el
  })
  const text = d.querySelector('p').textContent
  d.querySelector(`[data-ask="${ok ? 'ok' : 'cancel'}"]`).click()
  return text
}

export const askOpen = () => !!document.querySelector('dialog.ask[open]')
