// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { backAction, cancelDialog, isDarkPage } from '../src/native.js'
import { paymentsOn } from '../src/platform.js'
import { setLang } from '../src/i18n.js'

afterEach(() => {
  delete globalThis.Capacitor
  document.body.innerHTML = ''
  delete document.documentElement.dataset.theme
  vi.unstubAllEnvs()
})

describe('Android back button', () => {
  it('closes the dialog on top first, then goes back in history, then leaves the app', () => {
    document.body.innerHTML = '<dialog id="a" open></dialog><dialog id="b" open></dialog><dialog id="c"></dialog>'
    const a = backAction(document, true)
    expect(a.kind).toBe('dialog')
    expect(a.dialog.id).toBe('b')
    document.body.innerHTML = ''
    expect(backAction(document, true)).toEqual({ kind: 'history' })
    expect(backAction(document, false)).toEqual({ kind: 'exit' })
  })

  it('closes a dialog like Esc: a cancel handler can keep it open', () => {
    document.body.innerHTML = '<dialog id="d" open></dialog>'
    const d = document.getElementById('d')
    d.close = vi.fn(() => d.removeAttribute('open'))
    const keep = (e) => e.preventDefault()
    d.addEventListener('cancel', keep)
    cancelDialog(d)
    expect(d.close).not.toHaveBeenCalled()
    d.removeEventListener('cancel', keep)
    cancelDialog(d)
    expect(d.close).toHaveBeenCalledOnce()
  })
})

describe('system bar icons', () => {
  it('follow the saved theme, else the system', () => {
    const win = (dark) => ({ matchMedia: () => ({ matches: dark }) })
    document.documentElement.dataset.theme = 'dark'
    expect(isDarkPage(document, win(false))).toBe(true)
    document.documentElement.dataset.theme = 'light'
    expect(isDarkPage(document, win(true))).toBe(false)
    delete document.documentElement.dataset.theme
    expect(isDarkPage(document, win(true))).toBe(true)
  })
})

describe('native app texts and payments', () => {
  it('sells nothing in the store apps, even with payments on', () => {
    vi.stubEnv('VITE_PAYMENTS', '1')
    expect(paymentsOn()).toBe(true)
    globalThis.Capacitor = { isNativePlatform: () => true, isPluginAvailable: () => false }
    expect(paymentsOn()).toBe(false)
  })
  it('sells in the APK published on GitHub, which is not on a store', () => {
    vi.stubEnv('VITE_PAYMENTS', '1')
    globalThis.Capacitor = { isNativePlatform: () => true, isPluginAvailable: (name) => name === 'ArUpdate' }
    expect(paymentsOn()).toBe(true)
    vi.stubEnv('VITE_PAYMENTS', '0')
    expect(paymentsOn()).toBe(false)
  })

  it('the store app has no uninstall steps or local wipe in the menu', async () => {
    const { menuHtml } = await import('../src/ui/menu.js')
    expect(menuHtml(false)).toContain('data-menu="uninstall"')
    expect(menuHtml(false)).toContain('data-menu="wipe"')
    expect(menuHtml(true)).not.toContain('data-menu="uninstall"')
    expect(menuHtml(true)).not.toContain('data-menu="wipe"')
  })
})
