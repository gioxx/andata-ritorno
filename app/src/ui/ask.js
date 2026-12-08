// In-app replacements for alert() and confirm(): the browser's own boxes look foreign (and, in the
// native app, like a system error). Same dialog style as the rest of A/R, on every platform.
import { t } from '../i18n.js'
import { esc } from './esc.js'
import { openModal } from './dialogs.js'

let seq = 0

/**
 * @param {string} message plain text; line breaks are kept
 * @param {{title?: string, ok: string, cancel?: string|null, danger?: boolean}} o
 * @returns {Promise<boolean>} true: the main button; false: cancel, Esc, back button
 */
function show(message, { title, ok, cancel = null, danger = false }) {
  const d = document.createElement('dialog')
  d.className = 'ask'
  d.setAttribute('role', cancel ? 'alertdialog' : 'dialog')
  const id = `askMsg${++seq}`
  const msg = `<p class="plain" id="${id}">${esc(message).replace(/\n/g, '<br>')}</p>`
  d.innerHTML = `<form method="dialog">${title ? `<h3>${esc(title)}</h3>` : ''}${msg}
    <div class="row"><button type="button" class="${danger ? 'primary danger-fill' : 'primary'}" data-ask="ok">${esc(ok)}</button></div>
    ${cancel ? `<button type="button" class="cancel" data-ask="cancel">${esc(cancel)}</button>` : ''}</form>`
  // Named by its title, else by the message itself.
  if (!title) d.setAttribute('aria-labelledby', id)
  d.setAttribute('aria-describedby', id)
  document.body.append(d)
  return new Promise((resolve) => {
    let answer = false
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ask]')
      if (!b) return
      answer = b.dataset.ask === 'ok'
      d.close()
    })
    d.addEventListener('close', () => { d.remove(); resolve(answer) }, { once: true })
    // A question: focus stays off the main button, so a stray Enter cannot confirm a deletion.
    openModal(d, { focus: cancel ? d.querySelector(`#${id}`) : null })
  })
}

/** Like alert(): resolves once the user closed it. */
export async function showAlert(message, { title } = {}) {
  await show(message, { title, ok: t('common.ok') })
}

/**
 * Like confirm(), but asynchronous.
 * @param {{title?: string, ok?: string, cancel?: string, danger?: boolean}} [o] danger: the main
 *   button deletes something (red)
 */
export function askConfirm(message, { title, ok = t('common.ok'), cancel = t('common.cancel'), danger = false } = {}) {
  return show(message, { title, ok, cancel, danger })
}
