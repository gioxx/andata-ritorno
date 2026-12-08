// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { showAlert, askConfirm } from '../src/ui/ask.js'
import { dragOutcome, CLOSE_PX } from '../src/ui/sheet.js'
import { setLang, t } from '../src/i18n.js'
import { answerAsk } from './helpers/ask.js'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { if (!this.open) return; this.removeAttribute('open'); setTimeout(() => this.dispatchEvent(new Event('close')), 0) }
})
beforeEach(() => { document.body.innerHTML = ''; setLang('it') })

describe('in-app alert and confirm', () => {
  it('an alert shows the message, keeps line breaks, and goes away once closed', async () => {
    const done = showAlert('Prima riga\nseconda <b>riga</b>')
    const d = document.querySelector('dialog.ask')
    expect(d.querySelector('p').innerHTML).toBe('Prima riga<br>seconda &lt;b&gt;riga&lt;/b&gt;')
    expect(d.querySelector('[data-ask="cancel"]')).toBeNull()
    await answerAsk()
    await done
    expect(document.querySelector('dialog.ask')).toBeNull()
  })

  it('confirm resolves true only on the main button', async () => {
    let p = askConfirm('Eliminare?', { ok: t('common.delete'), danger: true })
    const d = document.querySelector('dialog.ask')
    expect(d.getAttribute('role')).toBe('alertdialog')
    expect(d.querySelector('[data-ask="ok"]').textContent).toBe('Elimina')
    expect(d.querySelector('[data-ask="ok"]').classList.contains('danger-fill')).toBe(true)
    // Focus is on the question, not on the button that deletes.
    expect(document.activeElement).not.toBe(d.querySelector('[data-ask="ok"]'))
    await answerAsk(false)
    expect(await p).toBe(false)
    p = askConfirm('Eliminare?')
    await answerAsk(true)
    expect(await p).toBe(true)
  })

  it('Esc (or the back button) counts as no', async () => {
    const p = askConfirm('Eliminare?')
    const d = document.querySelector('dialog.ask')
    d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(await p).toBe(false)
  })
})

describe('bottom sheet drag', () => {
  it('closes when dragged far enough or flicked down, else springs back', () => {
    expect(dragOutcome(CLOSE_PX, 1000)).toBe('close')
    expect(dragOutcome(40, 1000)).toBe('back') // slow and short
    expect(dragOutcome(40, 50)).toBe('close') // flicked
    expect(dragOutcome(10, 5)).toBe('back') // a jitter is not a flick
    expect(dragOutcome(-30, 50)).toBe('back')
  })
})
