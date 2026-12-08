// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { initialFocus } from '../src/ui/dialogs.js'

const coarse = (on) => { window.matchMedia = (q) => ({ matches: on && q.includes('coarse') }) }
const dialog = () => {
  const d = document.createElement('dialog')
  d.innerHTML = '<h3>Nuova scheda</h3><input type="text" id="name"><button id="ok">OK</button>'
  document.body.append(d)
  return d
}
afterEach(() => { delete window.matchMedia; delete globalThis.Capacitor; document.body.innerHTML = '' })

describe('initial focus of a modal', () => {
  it('with a mouse and keyboard the text field takes it', () => {
    coarse(false)
    const d = dialog()
    expect(initialFocus(d)).toBe(d.querySelector('#name'))
  })
  it('on a touch screen the title takes it, so no keyboard pops up', () => {
    coarse(true)
    const d = dialog()
    const t = initialFocus(d)
    expect(t).toBe(d.querySelector('h3'))
    expect(t.getAttribute('tabindex')).toBe('-1')
  })
  it('in the store app too, whatever the pointer', () => {
    coarse(false)
    globalThis.Capacitor = { isNativePlatform: () => true }
    const d = dialog()
    expect(initialFocus(d)).toBe(d.querySelector('h3'))
  })
  it('a button keeps the focus on touch screens too', () => {
    coarse(true)
    const d = dialog()
    d.querySelector('input').remove()
    expect(initialFocus(d)).toBe(d.querySelector('#ok'))
  })
})
