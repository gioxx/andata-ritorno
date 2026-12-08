// Native app only (Capacitor, iOS and Android): back button, system bar colours, sharing files.
// main.js loads it with import() inside the app, so the web build never downloads it.
import { App } from '@capacitor/app'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { Haptics, ImpactStyle } from '@capacitor/haptics'

/**
 * What the Android back button does first: close the dialog on top (as Esc would), go back in
 * the app's history (the photo viewer pushes a state), or leave the app.
 * @param {Document} doc @param {boolean} canGoBack
 * @returns {{kind: 'dialog', dialog: HTMLDialogElement} | {kind: 'history'} | {kind: 'exit'}}
 */
export function backAction(doc, canGoBack) {
  const open = [...doc.querySelectorAll('dialog[open]')]
  if (open.length) return { kind: 'dialog', dialog: open[open.length - 1] } // the last one opened is on top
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
    const a = backAction(document, canGoBack)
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
 * An invite or licence link opened the app (App Links / Universal Links): `handle(url)` gets it,
 * for the link that started the app and for each one while it runs.
 * @param {(url: string) => void} handle
 */
export async function onAppLink(handle) {
  App.addListener('appUrlOpen', ({ url }) => { if (url) handle(url) })
  try {
    const launch = await App.getLaunchUrl()
    if (launch?.url) handle(launch.url)
  } catch { /* no launch link */ }
}
