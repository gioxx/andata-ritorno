// Store apps cannot update themselves like the web app: when the server stops serving an old
// version (a change the old code cannot follow), that version shows one screen asking to update.
import { t } from '../i18n.js'
import { apiBase, openExternal } from '../platform.js'
import { esc } from './esc.js'

/** True when version a is older than b ('3.5.0' < '3.10.0'); false when either is not x.y.z. */
export function olderThan(a, b) {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  if (pa.length !== 3 || pb.length !== 3 || [...pa, ...pb].some(Number.isNaN)) return false
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i]
  return false
}

/**
 * Ask the server whether this version is still served.
 * @returns {Promise<{update: boolean, url: string|null}>} never rejects: offline = carry on
 */
export async function needsUpdate({ platform, version, fetchFn = (...a) => fetch(...a) }) {
  try {
    const res = await fetchFn(`${apiBase()}/api/public/app`, { credentials: 'omit' })
    if (!res.ok) return { update: false, url: null }
    const cfg = await res.json()
    const min = cfg?.minVersion?.[platform]
    return { update: !!min && olderThan(version, min), url: cfg?.store?.[platform] ?? null }
  } catch {
    return { update: false, url: null }
  }
}

/**
 * The screen over everything; the data stays on the phone for the updated app.
 * @param {string|null} url the store page (Play, App Store)
 * @param {(say: (text: string) => void) => unknown} [install] the APK from GitHub installs in place
 *   instead, telling its progress in the screen's text
 */
export function showUpdateWall(url, install) {
  const el = document.createElement('div')
  el.className = 'update-wall'
  el.setAttribute('role', 'alertdialog')
  el.setAttribute('aria-modal', 'true')
  el.setAttribute('aria-labelledby', 'updateWallTitle')
  el.innerHTML = `<img src="/icons/icon.svg" alt="" width="72" height="72"><h2 id="updateWallTitle">${esc(t('storeUpdate.title'))}</h2><p>${esc(t(install ? 'storeUpdate.bodyDirect' : 'storeUpdate.body'))}</p>${url || install ? `<button type="button" class="primary">${esc(t('storeUpdate.action'))}</button>` : ''}`
  const say = (text) => { el.querySelector('p').textContent = text }
  el.querySelector('button')?.addEventListener('click', () => (install ? install(say) : openExternal(url)))
  for (const n of document.body.children) n.inert = true
  document.body.append(el)
  return el
}
