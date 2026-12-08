// Store app launch: the system splash (Android) or launch screen (iOS) hands over to an identical
// one in the page (#splash in index.html), which zooms away once the first screen is drawn.
import { isNative } from '../platform.js'

const MAX_WAIT_MS = 2500 // a slow start still opens the app
const OUT_MS = 520

let started = false

/** Android keeps its system splash until the page has painted ours: then there is no blank frame. */
async function releaseSystemSplash() {
  if (globalThis.Capacitor?.getPlatform?.() !== 'android') return
  try {
    const { registerPlugin } = await import('@capacitor/core')
    await registerPlugin('ArSplash').ready()
  } catch { /* an older shell without the plugin: its splash goes by itself */ }
  await new Promise((r) => setTimeout(r, 60)) // the system splash's own removal
}

/** Zoom the page's splash away and bring the app in. Safe to call more than once. */
export async function revealApp() {
  const el = document.getElementById('splash')
  if (started || !el) return
  started = true
  if (!isNative()) { el.remove(); return }
  await releaseSystemSplash()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  document.documentElement.classList.add('splash-out')
  const done = () => { el.remove(); document.documentElement.classList.remove('splash-out', 'splashing') }
  el.addEventListener('animationend', (e) => { if (e.target === el) done() }, { once: false })
  setTimeout(done, OUT_MS + 200)
}

/** Call at start-up: the splash goes when the app is drawn, or after MAX_WAIT_MS at the latest. */
export function initSplash() {
  if (!document.getElementById('splash')) return
  document.documentElement.classList.add('splashing')
  setTimeout(revealApp, MAX_WAIT_MS)
}
