// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { olderThan, needsUpdate, showUpdateWall } from '../src/ui/storeUpdate.js'

afterEach(() => { document.body.innerHTML = '' })
const reply = (body, ok = true) => async () => ({ ok, json: async () => body })

describe('store app updates', () => {
  it('compares versions number by number', () => {
    expect(olderThan('3.5.0', '3.6.0')).toBe(true)
    expect(olderThan('3.9.9', '3.10.0')).toBe(true)
    expect(olderThan('3.6.0', '3.6.0')).toBe(false)
    expect(olderThan('4.0.0', '3.9.0')).toBe(false)
    expect(olderThan('dev', '3.6.0')).toBe(false) // a dev build is never locked out
  })
  it('asks to update only below the platform minimum', async () => {
    const cfg = { minVersion: { android: '3.6.0', ios: null }, store: { android: 'https://play.google.com/store/apps/details?id=org.gxware.ar', ios: null } }
    expect(await needsUpdate({ platform: 'android', version: '3.5.0', fetchFn: reply(cfg) })).toEqual({ update: true, url: cfg.store.android })
    expect((await needsUpdate({ platform: 'android', version: '3.6.0', fetchFn: reply(cfg) })).update).toBe(false)
    expect((await needsUpdate({ platform: 'ios', version: '1.0.0', fetchFn: reply(cfg) })).update).toBe(false)
  })
  it('carries on when the server cannot be reached', async () => {
    expect(await needsUpdate({ platform: 'android', version: '1.0.0', fetchFn: async () => { throw new TypeError('offline') } })).toEqual({ update: false, url: null })
    expect((await needsUpdate({ platform: 'android', version: '1.0.0', fetchFn: reply({}, false) })).update).toBe(false)
  })
  it('covers the app and leaves nothing else reachable', () => {
    document.body.innerHTML = '<div id="app"><button>x</button></div>'
    const wall = showUpdateWall('https://play.google.com/store/apps/details?id=org.gxware.ar')
    expect(wall.getAttribute('role')).toBe('alertdialog')
    expect(document.getElementById('app').inert).toBe(true)
    expect(wall.querySelector('button')).not.toBeNull()
  })
  it('installs the GitHub APK in place, with its progress in the screen', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    const install = vi.fn((say) => say('50%'))
    const wall = showUpdateWall(null, install)
    wall.querySelector('button').click()
    expect(install).toHaveBeenCalled()
    expect(wall.querySelector('p').textContent).toBe('50%')
  })
})
