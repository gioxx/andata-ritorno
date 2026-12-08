// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { newerRelease, percent, initAppUpdate, MANIFEST_URL, CHECK_EVERY_MS } from '../src/ui/appUpdate.js'

afterEach(() => { document.body.innerHTML = '' })

const sha = 'a'.repeat(64)
const release = { versionCode: 12, version: '3.6.0', url: 'https://github.com/gioxx/andata-ritorno/releases/download/android-v3.6.0/AR.apk', sha256: sha }

function fakePlugin({ installed = 10, debug = false, manifest = release, install = async () => ({ status: 'installing' }) } = {}) {
  const listeners = {}
  return {
    listeners,
    info: vi.fn(async () => ({ versionCode: installed, versionName: '3.5.0', debug })),
    check: vi.fn(async () => ({ manifest: JSON.stringify(manifest) })),
    install: vi.fn(install),
    canInstall: vi.fn(async () => ({ allowed: true })),
    addListener: vi.fn(async (name, fn) => { listeners[name] = fn; return { remove: () => { delete listeners[name] } } }),
  }
}
function fakeToast() {
  const t = { shown: 0, hidden: 0, go: null }
  t.make = (register) => {
    t.go = register({ onNeedRefresh: () => { t.shown++ } })
    return { show: () => { t.shown++ }, hide: () => { t.hidden++ } }
  }
  return t
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('direct APK updates', () => {
  it('accepts only a well-formed, newer release', () => {
    expect(newerRelease(release, 10)).toEqual(release)
    expect(newerRelease(release, 12)).toBeNull()
    expect(newerRelease({ ...release, url: 'http://x/AR.apk' }, 1)).toBeNull()
    expect(newerRelease({ ...release, sha256: 'xyz' }, 1)).toBeNull()
    expect(newerRelease({ ...release, versionCode: '13' }, 1)).toBeNull()
    expect(newerRelease(null, 1)).toBeNull()
  })
  it('works out the download percent', () => {
    expect(percent(50, 200)).toBe(25)
    expect(percent(10, -1)).toBeNull()
  })
  it('stays off in a debug build', async () => {
    const plugin = fakePlugin({ debug: true })
    expect(await initAppUpdate({ plugin, toast: fakeToast().make, onVisible: () => {} })).toBeNull()
    expect(plugin.check).not.toHaveBeenCalled()
  })
  it('announces a newer build and installs it from the notice', async () => {
    const plugin = fakePlugin()
    const toast = fakeToast()
    await initAppUpdate({ plugin, toast: toast.make, onVisible: () => {} })
    await flush()
    expect(plugin.check).toHaveBeenCalledWith({ url: MANIFEST_URL })
    expect(toast.shown).toBe(1)
    await toast.go(true)
    expect(plugin.install).toHaveBeenCalledWith({ url: release.url, sha256: sha })
    expect(document.querySelector('.snack:not(.out) .msg').textContent).toMatch(/Installo|Installing/)
  })
  it('says nothing when the app is up to date or offline', async () => {
    const toast = fakeToast()
    await initAppUpdate({ plugin: fakePlugin({ installed: 12 }), toast: toast.make, onVisible: () => {} })
    const offline = fakePlugin()
    offline.check = vi.fn(async () => { throw new Error('offline') })
    await initAppUpdate({ plugin: offline, toast: toast.make, onVisible: () => {} })
    await flush()
    expect(toast.shown).toBe(0)
  })
  it('goes on by itself once back from the permission page, with no message over the notice', async () => {
    let answer = { status: 'permission' }
    const plugin = fakePlugin({ install: async () => answer })
    const toast = fakeToast()
    let visible
    const u = await initAppUpdate({ plugin, toast: toast.make, onVisible: (fn) => { visible = fn } })
    await flush()
    await u.installNow()
    expect(document.querySelector('.snack:not(.out)')).toBeNull()
    expect(toast.shown).toBe(2) // announced, then back after the settings opened
    answer = { status: 'installing' }
    await visible()
    expect(plugin.install).toHaveBeenCalledTimes(2)
    expect(document.querySelector('.snack:not(.out) .msg').textContent).toMatch(/Installo|Installing/)
  })
  it('leaves the notice when the user comes back without allowing installs', async () => {
    const plugin = fakePlugin({ install: async () => ({ status: 'permission' }) })
    plugin.canInstall = vi.fn(async () => ({ allowed: false }))
    let visible
    const u = await initAppUpdate({ plugin, toast: fakeToast().make, onVisible: (fn) => { visible = fn } })
    await flush()
    await u.installNow()
    await visible()
    expect(plugin.install).toHaveBeenCalledTimes(1)
  })
  it('in the update screen, says what to allow in the screen itself', async () => {
    const plugin = fakePlugin({ install: async () => ({ status: 'permission' }) })
    const toast = fakeToast()
    const u = await initAppUpdate({ plugin, toast: toast.make, onVisible: () => {} })
    await flush()
    const said = []
    await u.installNow((text) => said.push(text))
    expect(said.at(-1)).toMatch(/Consenti|Allow/)
    expect(toast.shown).toBe(1) // the screen covers the app: no notice under it
  })
  it('reports a failed download and an installer refusal', async () => {
    const plugin = fakePlugin({ install: async () => { throw new Error('SHA-256 mismatch') } })
    const toast = fakeToast()
    const u = await initAppUpdate({ plugin, toast: toast.make, onVisible: () => {} })
    await flush()
    await u.installNow()
    expect(document.querySelector('.snack:not(.out) .msg').textContent).toMatch(/non riuscito|didn't go through/)
    document.body.innerHTML = ''
    plugin.listeners.failed({ status: 4, message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' })
    expect(document.querySelector('.snack:not(.out) .msg').textContent).toMatch(/non riuscito|didn't go through/)
  })
  it('looks again on return only after a while', async () => {
    let clock = 0
    let visible
    const plugin = fakePlugin({ installed: 12 })
    await initAppUpdate({ plugin, toast: fakeToast().make, now: () => clock, onVisible: (fn) => { visible = fn } })
    await flush()
    visible()
    expect(plugin.check).toHaveBeenCalledTimes(1)
    clock = CHECK_EVERY_MS
    visible()
    expect(plugin.check).toHaveBeenCalledTimes(2)
  })
})
