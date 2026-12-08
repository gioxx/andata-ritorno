// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'

afterEach(() => { delete globalThis.Capacitor; document.body.innerHTML = '' })

describe('launch splash', () => {
  it('on the web it is never shown: removed at once', async () => {
    document.body.innerHTML = '<div id="splash"></div><div id="app"></div>'
    const { revealApp } = await import('../src/ui/splash.js')
    await revealApp()
    expect(document.getElementById('splash')).toBeNull()
  })
})
