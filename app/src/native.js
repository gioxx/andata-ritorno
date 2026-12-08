// Native app only (Capacitor, iOS and Android): back button, system bar colours, sharing files.
// main.js loads it with import() inside the app, so the web build never downloads it.
import { App } from '@capacitor/app'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { topModal } from './ui/dialogs.js'

/**
 * What the Android back button does first: close the modal on top (as Esc would), go back in the
 * app's history (the photo viewer pushes a state), or leave the app. "On top" is the modal opened
 * last: document order says nothing (the source picker sits before the edit dialog in the page).
 * @param {Document} doc @param {boolean} canGoBack
 * @param {Element|null} [top] the topmost modal (dialogs.js keeps the stack); a dialog opened
 *   without openModal is still found in the page
 * @returns {{kind: 'dialog', dialog: HTMLDialogElement} | {kind: 'history'} | {kind: 'exit'}}
 */
export function backAction(doc, canGoBack, top = null) {
  if (top instanceof HTMLDialogElement && top.open) return { kind: 'dialog', dialog: top }
  if (!top) {
    const open = [...doc.querySelectorAll('dialog[open]')]
    if (open.length) return { kind: 'dialog', dialog: open[open.length - 1] }
  }
  return canGoBack ? { kind: 'history' } : { kind: 'exit' }
}

/** Close a dialog like Esc does: its 'cancel' handlers run first and may keep it open. */
export function cancelDialog(dialog) {
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
}

/** Dark page (saved theme, or the system's when the theme is 'auto'): light icons on the bars. */
export function isDarkPage(doc = document, win = window) {
  const th = doc.documentElement.dataset.theme
  if (th === 'dark' || th === 'light') return th === 'dark'
  return win.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

function syncBars() {
  SystemBars.setStyle({ style: isDarkPage() ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
}

/** Base64 of a Blob, for the Filesystem plugin (it takes text only). */
async function blobToBase64(blob) {
  const url = await new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
  return String(url).slice(String(url).indexOf(',') + 1)
}

/**
 * Hand a file to the system share sheet (Drive, Files, mail…). The WebView can neither download a
 * blob nor share files itself, so the file goes through the app's cache folder first.
 * Throws an AbortError when the user closes the sheet, like navigator.share.
 * @param {File} file @returns {Promise<boolean>} true: shared
 */
export async function shareFile(file, title) {
  const { uri } = await Filesystem.writeFile({ path: file.name, data: await blobToBase64(file), directory: Directory.Cache })
  // Not deleted afterwards: the app picked may still be reading it. Same name per day, and the
  // system clears the cache folder when space runs low.
  try {
    await Share.share({ title, files: [uri] })
    return true
  } catch (e) {
    if (/cancel/i.test(String(e?.message))) throw new DOMException('Share cancelled', 'AbortError')
    throw e
  }
}

/** A short tap of the vibration motor: 'light' for picks and drags, 'medium' for a done action. */
export function haptic(kind = 'light') {
  Haptics.impact({ style: kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {})
}

export function initNative() {
  App.addListener('backButton', ({ canGoBack }) => {
    const a = backAction(document, canGoBack, topModal())
    if (a.kind === 'dialog') cancelDialog(a.dialog)
    else if (a.kind === 'history') history.back()
    else App.minimizeApp() // like the home button: the app keeps its state for next time
  })
  // Icons of the status and navigation bars follow the app's theme, not only the system's.
  syncBars()
  new MutationObserver(syncBars).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', syncBars)
}

/**
 * The same link delivered twice within `ms` (some systems report the launch link both through
 * getLaunchUrl and appUrlOpen) counts once; tapped again later, it opens its screen again.
 * @returns {(url: string, now?: number) => boolean} true: handle this one
 */
export function linkOnce(ms = 3000) {
  let last = ''
  let at = -Infinity
  return (url, now = Date.now()) => {
    if (url === last && now - at < ms) return false
    last = url
    at = now
    return true
  }
}

/**
 * An invite or licence link opened the app (App Links / Universal Links): `handle(url)` gets it,
 * for the link that started the app and for each one while it runs.
 * @param {(url: string) => void} handle
 */
export async function onAppLink(handle) {
  const fresh = linkOnce()
  const take = (url) => { if (url && fresh(url)) handle(url) }
  App.addListener('appUrlOpen', ({ url }) => take(url))
  try {
    const launch = await App.getLaunchUrl()
    take(launch?.url)
  } catch { /* no launch link */ }
}
