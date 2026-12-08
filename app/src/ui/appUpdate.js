// The Android APK published on GitHub Releases (not the Play build) updates itself: it reads the
// manifest of the latest release, announces a newer build with the same notice as the web app,
// and installs it through the system installer (native plugin ArUpdate, src/direct on Android).
import { t } from '../i18n.js'
import { showSnack, hideSnack } from './snackbar.js'

/** The newest release's manifest: GitHub redirects "latest" to the release marked as such. */
export const MANIFEST_URL = 'https://github.com/gioxx/andata-ritorno/releases/latest/download/android.json'
/** An app left open (or reopened) looks again after this long. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

/**
 * The manifest, if it names a build newer than the installed one; null otherwise or when malformed.
 * @param {unknown} m @param {number} installedCode
 * @returns {{versionCode: number, version: string, url: string, sha256: string} | null}
 */
export function newerRelease(m, installedCode) {
  if (!m || typeof m !== 'object') return null
  const { versionCode, version, url, sha256 } = /** @type {any} */ (m)
  if (!Number.isInteger(versionCode) || versionCode <= installedCode) return null
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return null
  if (typeof url !== 'string' || !url.startsWith('https://')) return null
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null
  return { versionCode, version, url, sha256 }
}

/** Percent of a download, or null when the size is unknown. */
export const percent = (done, total) => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : null)

/**
 * Wire the updater to the update notice.
 * @param {{plugin: any, toast: (register: Function) => {show: Function, hide: Function}, now?: () => number, onVisible?: (fn: () => void) => void}} deps
 * @returns {Promise<{check: () => Promise<boolean>, installNow: (say?: (text: string) => void) => Promise<void>} | null>} null in debug builds
 */
export async function initAppUpdate({ plugin, toast, now = Date.now, onVisible = (fn) => document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') fn() }) }) {
  const info = await plugin.info()
  // A debug build is signed with the debug key: Android would refuse the release APK over it.
  if (info.debug) return null
  let latest = null
  let lastCheck = 0
  let busy = false
  // Sent to the settings to allow installs: back in the app, the install goes on by itself.
  let waitingPermission = null
  let announce = () => {}
  const notice = toast(({ onNeedRefresh }) => {
    announce = onNeedRefresh
    return () => installNow()
  })

  async function check() {
    lastCheck = now()
    try {
      const { manifest } = await plugin.check({ url: MANIFEST_URL })
      latest = newerRelease(JSON.parse(manifest), info.versionCode) ?? latest
    } catch {
      return false // offline, or no release yet: try again later
    }
    if (latest) announce()
    return !!latest
  }

  /** @param {(text: string) => void} [say] where to show the progress (default: a snackbar) */
  async function installNow(say) {
    if (busy) return
    if (!latest && !(await check())) {
      ;(say ?? showSnack)(t('appUpdate.failed'))
      return
    }
    busy = true
    const show = say ?? ((text) => {
      const el = document.querySelector('body > .snack:not(.out) .msg')
      if (el) el.textContent = text
      else showSnack(text, { ms: 10 * 60 * 1000 })
    })
    notice.hide()
    show(t('appUpdate.downloading'))
    const sub = await plugin.addListener('progress', ({ done, total }) => {
      const p = percent(done, total)
      show(p == null ? t('appUpdate.downloading') : t('appUpdate.progress', { p }))
    })
    try {
      const { status } = await plugin.install({ url: latest.url, sha256: latest.sha256 })
      if (status === 'permission') {
        // The system page says what to turn on. The notice stays, for a user who comes back without it.
        waitingPermission = { say }
        if (say) say(t('appUpdate.permission'))
        else { hideSnack(); notice.show() }
      } else show(t('appUpdate.installing'))
    } catch {
      if (!say) hideSnack()
      ;(say ?? showSnack)(t('appUpdate.failed'))
      notice.show()
    } finally {
      busy = false
      sub.remove()
    }
  }

  // The installer itself may refuse (a build signed with another key, no space left).
  plugin.addListener('failed', () => {
    if (!busy) { hideSnack(); showSnack(t('appUpdate.failed')); notice.show() }
  })
  onVisible(async () => {
    if (waitingPermission) {
      const { say } = waitingPermission
      waitingPermission = null
      try {
        if ((await plugin.canInstall()).allowed) return installNow(say)
      } catch { /* the notice is still there */ }
    }
    if (now() - lastCheck >= CHECK_EVERY_MS) check()
  })
  check()
  return { check, installNow }
}
