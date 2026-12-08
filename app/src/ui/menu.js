// Side drawer (slides from the right): backup info, export/import, tabs, "Da rifare", theme, language.
import { store, load, runExclusive } from '../store.js'
import { getMeta, setMeta } from '../db.js'
import { exportBackup, backupFileName, markBackupDone, familyKitOf } from '../backup/exporter.js'
import { hooks } from './render.js'
import { openTabManager } from './tabs.js'
import { openCategoryManager } from './categories.js'
import { reportError, openModal, labelDialog } from './dialogs.js'
import { keepFocus } from './focus.js'
import { withBusy, importFile, pickImportFile } from './importFlow.js'
import { getTheme, setTheme } from '../theme.js'
import { t, getLang, getLangChoice, setLang, onLangChange } from '../i18n.js'
import { currentPlatform, isStandalone, isNative, openExternal, paymentsOn } from '../platform.js'
import { PRIVACY_URL } from '../legal.js'
import { canPromptInstall, promptInstall } from '../install.js'
import { openInstallSteps, openUninstallSteps } from './appDialogs.js'
import { openWipeFlow } from './wipeFlow.js'
import { menuFooter } from './about.js'
import { getFamily } from '../sync/family.js'
import { syncStatus, syncNow, subscribeSync, isProgressOnly } from '../sync/engine.js'
import { familyMenuHtml } from './familyMenu.js'
import { noteManualSync } from './syncLine.js'
import { familyHooks, openCodeDialog, openDevices, openKit, openLeave, openRenew, leaveBeforeWipe } from './familyDialogs.js'
import { downloadIcon, uploadIcon, layersIcon, tagsIcon, todoIcon, monitorIcon, sunIcon, moonIcon, smartphoneIcon, uninstallIcon, eraseIcon, shieldIcon, guideIcon, statsIcon, closeIcon } from './icons.js'
import { statsOn, setStatsOn, markNoticeSeen } from '../stats.js'
import { showAlert, askConfirm } from './ask.js'
import { backupInfoLine, persistLine, removeTodo, failureRow, exportErrorMessage } from './model.js'

let dlg = null
let db = null

const payments = paymentsOn()
/** Payment Links open in a new tab; with payments off the row falls back to typing a code. */
const openPayment = (link) => (payments && link ? window.open(link, '_blank', 'noopener') : openCodeDialog())

async function renderFamily() {
  const section = dlg?.querySelector('#familySection')
  if (!section) return
  const family = await getFamily(db)
  keepFocus(section, () => { section.innerHTML = familyMenuHtml({ family, info: syncStatus, payments }) })
}

const themes = () => [['auto', monitorIcon, t('menu.themeAuto')], ['light', sunIcon, t('menu.themeLight')], ['dark', moonIcon, t('menu.themeDark')]]
// Language names stay in their own language so they are findable from the wrong one.
const langs = () => [['auto', t('menu.langAuto')], ['it', 'Italiano'], ['en', 'English']]

/** Menu row: icon holder + label (+ optional right-hand pill). */
const menuItem = (act, icon, label, extra = '', cls = '') => `<button type="button" class="menuItem${cls}" data-menu="${act}"${act === 'todo' ? ' id="todoBtn" hidden' : ''}><span class="ic">${icon}</span>${label}${extra}</button>`

/** Ask the browser not to evict our data; null when unsupported. */
async function persistence() {
  // The store app's data is the app's own, not a site's the browser may evict: no line about it.
  if (isNative() || !navigator.storage?.persist) return null
  try { return (await navigator.storage.persisted()) || (await navigator.storage.persist()) } catch { return null }
}

function renderThemeSeg() {
  const cur = getTheme()
  const seg = dlg.querySelector('#themeSeg')
  keepFocus(seg, () => { seg.innerHTML = themes().map(([v, icon, l]) => `<button type="button" data-theme-choice="${v}" class="${v === cur ? 'active' : ''}" aria-pressed="${v === cur}">${icon}${l}</button>`).join('') })
}

function renderStatsSwitch() {
  const b = dlg.querySelector('#statsSwitch')
  const on = statsOn()
  b.setAttribute('aria-checked', String(on))
  b.querySelector('.badge').textContent = t(on ? 'menu.statsOn' : 'menu.statsOff')
}

function renderLangSeg() {
  const cur = getLangChoice()
  const seg = dlg.querySelector('#langSeg')
  keepFocus(seg, () => { seg.innerHTML = langs().map(([v, l]) => `<button type="button" data-lang-choice="${v}"${v === 'auto' ? '' : ` lang="${v}"`} class="${v === cur ? 'active' : ''}" aria-pressed="${v === cur}">${l}</button>`).join('') })
}

/** Fill the dynamic parts (info lines, todo badge, segmented controls). */
async function refresh() {
  const todo = (await getMeta(db, 'todo')) ?? []
  const last = await getMeta(db, 'lastBackupAt')
  const family = await getFamily(db)
  // In an active family the server keeps an encrypted copy: no backup reminders (export stays).
  const synced = !!family && !family.pending && !family.removed && syncStatus.state !== 'removed'
  // The cloud copy makes the local backup secondary: start that section folded (it can be reopened).
  dlg.querySelector('#backupSection').open = !synced
  dlg.querySelector('#backupInfo').textContent = backupInfoLine(store.items.length, last, synced)
  dlg.querySelector('#persistInfo').textContent = ''
  // Backups made in a family carry its recovery kit (backup.json is plain text).
  dlg.querySelector('#kitInfo').textContent = family && !family.pending ? t('family.backupHasKit') : ''
  const todoBtn = dlg.querySelector('#todoBtn')
  todoBtn.hidden = !todo.length
  todoBtn.querySelector('.badge').textContent = todo.length
  renderThemeSeg()
  renderLangSeg()
  renderStatsSwitch()
  await renderFamily()
  persistence().then((p) => { dlg.querySelector('#persistInfo').textContent = persistLine(p, synced) })
}

async function openMenu() {
  if (!dlg) build()
  if (dlg.open) return // double tap on the menu button
  await refresh()
  if (!dlg.open) openModal(dlg)
}

// The store app has no uninstall steps or local wipe: the system does both (app info > clear storage,
// uninstall); leaving the family still deletes the server copy, from the family section.
export const menuHtml = (native = isNative()) => `<h3 class="brand"><img src="/icons/icon.svg" alt="" width="32" height="32"><span>${t('app.name')}</span> <button type="button" class="close" data-menu="close" aria-label="${t('common.close')}">${closeIcon}</button></h3>
    <h4>${t('menu.family')}</h4>
    <div id="familySection"></div>
    <details id="backupSection" open><summary><h4>${t('menu.backup')}</h4></summary>
    <div class="info"><span id="backupInfo"></span><br><span id="persistInfo"></span><span id="kitInfo" class="kitInfo"></span></div>
    ${menuItem('export', downloadIcon, t('menu.export'))}
    ${menuItem('import', uploadIcon, t('menu.import'))}
    </details>
    <h4>${t('menu.tabsSection')}</h4>
    ${menuItem('tabs', layersIcon, t('menu.manageTabs'))}
    ${menuItem('categories', tagsIcon, t('menu.manageCategories'))}
    ${menuItem('todo', todoIcon, t('menu.todo'), '<span class="badge"></span>')}
    <h4>${t('menu.theme')}</h4>
    <div class="seg" id="themeSeg"></div>
    <h4>${t('menu.language')}</h4>
    <div class="seg" id="langSeg"></div>
    <h4>${t('menu.app')}</h4>
    ${isStandalone() ? '' : menuItem('install', smartphoneIcon, t('menu.installApp'))}
    ${native ? '' : menuItem('uninstall', uninstallIcon, t('menu.uninstallHow'))}
    ${menuItem('guide', guideIcon, t('menu.guide'))}
    ${menuItem('privacy', shieldIcon, t('menu.privacy'))}
    <button type="button" class="menuItem" id="statsSwitch" role="switch" aria-checked="false"><span class="ic">${statsIcon}</span><span class="txt">${t('menu.stats')}<small>${t('menu.statsHint')}</small></span><span class="badge"></span></button>
    ${native ? '' : menuItem('wipe', eraseIcon, t('menu.wipe'), '', ' danger')}
    ${menuFooter()}`

function build() {
  dlg = document.createElement('dialog')
  dlg.id = 'menu'
  dlg.innerHTML = menuHtml()
  document.body.append(dlg)
  // Last sync time, device count, removed state; progress ticks change nothing here.
  subscribeSync((_s, patch) => { if (dlg.open && !isProgressOnly(patch)) renderFamily() })
  // Relabel in place (the drawer stays open while the language is switched from it).
  onLangChange(() => { keepFocus(dlg, () => { dlg.innerHTML = menuHtml(); labelDialog(dlg) }); if (todoDlg?.open) renderTodo(); refresh() })
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { // the dialog itself is the target for both its padding and the backdrop
      const r = dlg.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close()
      return
    }
    const theme = e.target.closest('[data-theme-choice]')
    if (theme) { setTheme(theme.dataset.themeChoice); renderThemeSeg(); return } // stay open to see the result
    const lang = e.target.closest('[data-lang-choice]')
    if (lang) { setLang(lang.dataset.langChoice); return } // onLangChange redraws the drawer
    // A choice made here also answers the one-time notice.
    if (e.target.closest('#statsSwitch')) { setStatsOn(!statsOn()); markNoticeSeen(); renderStatsSwitch(); hooks.onStatsChange?.(); return }
    const item = e.target.closest('[data-menu]')
    if (!item) return
    dlg.close()
    const run = { close: () => {}, export: () => runExport(), import: () => pickImportFile(db), tabs: () => openTabManager(), categories: openCategoryManager, todo: openTodo, install: runInstall, uninstall: () => openUninstallSteps(), guide: () => openExternal(getLang() === 'it' ? 'https://ar.gxware.org/guida/' : 'https://ar.gxware.org/en/guide/'), privacy: () => openExternal(`${PRIVACY_URL}?lang=${getLang() === 'it' ? 'it' : 'en'}`), wipe: () => openWipeFlow({ db, onExport: () => runExport(), leave: leaveBeforeWipe }),
      unlock: () => openPayment(import.meta.env.VITE_STRIPE_LINK_FAMILY), code: openCodeDialog, 'invite-have': () => familyHooks.onJoinInvite(),
      restore: () => familyHooks.onRestore(), licence: () => familyHooks.onLicence(), sync: () => { noteManualSync(); syncNow('menu') }, devices: openDevices,
      kit: () => openKit(), renew: () => openRenew(), leave: openLeave }[item.dataset.menu]
    Promise.resolve(run()).catch(reportError)
  })
  // Swipe right on the drawer to close it.
  let x0 = null
  dlg.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX }, { passive: true })
  dlg.addEventListener('touchend', (e) => {
    if (x0 !== null && e.changedTouches[0].clientX - x0 > 60) dlg.close()
    x0 = null
  })
}

/**
 * Export with share sheet / download; tells the user only what they need to know.
 * @returns {Promise<boolean>} true only once the backup surely reached the user (shared, or a
 *   download the user confirmed finding): replacing data with the family's depends on it.
 */
export async function runExport({ includeKit } = {}) {
  const now = new Date()
  let result, saved = 0
  // In a family, the recovery kit goes in only if the user says so (the moving page always wants it).
  if (includeKit === undefined) includeKit = !!(await familyKitOf(db).catch(() => null)) && await askConfirm(t('export.askKit'), { ok: t('export.withKit'), cancel: t('export.withoutKit') })
  try {
    // Exclusive: a move during the export would be counted, then zeroed with the counter.
    result = await withBusy(() => runExclusive(async () => {
      saved = (await getMeta(db, 'unsavedCount')) ?? 0
      return exportBackup(db, { now, includeKit })
    }))
  } catch (e) {
    await showAlert(exportErrorMessage(e, store))
    return false
  }
  if (result === 'cancelled') return false
  // A download can be refused or dismissed without the page knowing: only the user can say it is there.
  if (result === 'downloaded') {
    const found = await askConfirm(t(currentPlatform() === 'ios' ? 'menu.fileSavedIos' : 'menu.fileSaved', { name: backupFileName(now) }), { ok: t('menu.fileFound'), cancel: t('menu.fileMissing') })
    if (!found) return false
    // The file is there even if recording it failed.
    try { await runExclusive(() => markBackupDone(db, now, saved)) } catch (e) { reportError(e); return true }
  }
  await load(db) // refreshes the unsaved-changes banner
  return true
}

/** Native prompt when the browser offered one, else the manual steps for this platform. */
async function runInstall() {
  if (canPromptInstall()) await promptInstall()
  else openInstallSteps()
}

let todoDlg = null
async function openTodo() {
  if (!todoDlg) {
    todoDlg = document.createElement('dialog')
    document.body.append(todoDlg)
    todoDlg.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-done]')
      if (!b) return
      try {
        const list = (await getMeta(db, 'todo')) ?? []
        const i = Number(b.dataset.done)
        if (i < list.length) await setMeta(db, 'todo', removeTodo(list, i))
        await renderTodo()
      } catch (err) { reportError(err) }
    })
  }
  await renderTodo()
  if (!todoDlg.open) openModal(todoDlg)
}

async function renderTodo() {
  const list = (await getMeta(db, 'todo')) ?? []
  if (!list.length) { todoDlg.close(); return }
  keepFocus(todoDlg, () => { todoDlg.innerHTML = `<form method="dialog"><h3>${t('menu.todoTitle', { n: list.length })}</h3>
    <ul class="failures">${list.map((f, i) => failureRow(f, `<button type="button" data-done="${i}">${t('menu.done')}</button>`)).join('')}</ul>
    <button value="" class="cancel">${t('common.close')}</button></form>`; labelDialog(todoDlg) })
}

export function initMenu(database) {
  db = database
  hooks.onMenu = openMenu
  hooks.onExport = () => runExport()
  hooks.onImportFile = (file) => importFile(db, file)
}
