// Sync status banner (status line, progress) and pull-to-refresh. They exist only on a device in a
// family. The banner floats under the header and shows only when there is something to say: a sync
// the user asked for, photos in transit, changes from another phone, offline, an error.
import { t } from '../i18n.js'
import { syncStatus } from '../sync/engine.js'
import { esc } from './esc.js'
import { familyError } from './familyMenu.js'
import { store } from '../store.js'
import { tick } from './haptics.js'

let active = false
/** Turn the line on (device in a family) or off. */
export const enableSyncLine = (on) => {
  active = !!on
  document.documentElement.classList.toggle('in-family', active) // gates the family-only CSS
  if (active) liveRegion() // in place before its first message, or that one would not be read
  else { flashUntil = 0; manual = false; prevStatus = null; updateBanner() }
}

const FLASH_MS = 3000
let manual = false // the user asked for this sync (pull, tap): show it running and say when done
let flashUntil = 0
let prevStatus = null
let flashTimer = null
let tapHandler = () => {}

/** The next sync is one the user asked for. */
export const noteManualSync = () => { manual = true }
/** What a tap on the banner does (sync now). */
export const setBannerTap = (fn) => { tapHandler = fn }

const PHOTO_PHASES = new Set(['upload-photos', 'download-photos'])

/**
 * Should the banner show? Pure: the caller keeps `flashUntil` and `manual` for the next call.
 * @param {{status:any, prev:any, manual:boolean, now:number, flashUntil:number}} a
 * @returns {{show:boolean, flashUntil:number, manual:boolean}}
 */
export function bannerDecision({ status, prev, manual: asked, now, flashUntil: until }) {
  if (status.state === 'removed' || status.state === 'error') return { show: true, flashUntil: until, manual: false }
  const p = syncProgress(status)
  const running = status.state === 'syncing' || !!p
  if (running) return { show: asked || (!!p && PHOTO_PHASES.has(p.phase)), flashUntil: until, manual: asked }
  const finished = !!prev && status.lastSyncAt && status.lastSyncAt !== prev.lastSyncAt
  const news = status.lastChanges?.count > 0 || status.movedOrphans > 0
  const wentOffline = status.state === 'offline' && prev?.state !== 'offline'
  if ((finished && (asked || news)) || wentOffline || (asked && status.state === 'offline')) {
    return { show: true, flashUntil: now + FLASH_MS, manual: false }
  }
  return { show: until > now, flashUntil: until, manual: asked && !finished }
}

/** The floating banner; made on first use, kept across screen redraws so it can slide in and out. */
function bannerEl() {
  let el = document.getElementById('syncbanner')
  if (!el) {
    el = document.createElement('div')
    el.id = 'syncbanner'
    el.className = 'syncbanner'
    el.addEventListener('click', (e) => { if (e.target.closest('.syncline')) tapHandler() })
    document.body.append(el)
  }
  return el
}

/** Show, refresh or hide the banner for the current status. */
function updateBanner() {
  const el = document.getElementById('syncbanner')
  if (!active) { if (el) { el.classList.remove('show'); el.inert = true } return }
  const now = Date.now()
  const d = bannerDecision({ status: syncStatus, prev: prevStatus, manual, now, flashUntil })
  prevStatus = { state: syncStatus.state, lastSyncAt: syncStatus.lastSyncAt }
  manual = d.manual
  flashUntil = d.flashUntil
  const b = bannerEl()
  const bar = b.querySelector('.syncbar')
  if (bar) patchBar(bar) // in place: the button (and its focus) stays; also while it slides away
  else if (d.show) b.innerHTML = renderSyncLine()
  if (d.show) {
    b.classList.add('show')
    b.inert = false
  } else {
    b.classList.remove('show')
    b.inert = true // its button stays out of reach while hidden
  }
  clearTimeout(flashTimer)
  if (flashUntil > now) flashTimer = setTimeout(updateBanner, flashUntil - now + 20)
}

/** "5 min ago" style wording; calendar days from yesterday on. */
export function ago(iso, now) {
  const min = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60000))
  if (min < 1) return t('sync.agoNow')
  if (min < 60) return t('sync.agoMin', { n: min })
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86400000)
  if (days < 1) return t('sync.agoHour', { n: Math.floor(min / 60) })
  return days === 1 ? t('sync.agoYesterday') : t('sync.agoDays', { n: days })
}

/**
 * @param {import('../sync/engine.js').SyncStatus} status
 * @param {Date} now
 * @param {Map<string,string|null>} deviceNames
 * @returns {string} '' when there is nothing to say yet
 */
export function syncLineText(status, now, deviceNames) {
  if (status.state === 'removed') return t('sync.removed')
  if (status.state === 'syncing') return t('sync.syncing')
  // Changes still waiting, appended to the offline and error wording.
  const waiting = status.pending > 0 ? ` · ${t('sync.pending', { n: status.pending })}` : ''
  if (status.state === 'offline') return t('sync.offline') + waiting
  if (status.state === 'error') return familyError(status.errorCode ?? 'internal') + waiting
  if (!status.lastSyncAt) return ''
  let text = t('sync.updated', { ago: ago(status.lastSyncAt, now) })
  const { count, by } = status.lastChanges
  if (count > 0) text += ` ${t('sync.changes', { n: count, name: deviceNames.get(by) || t('sync.otherDevice') })}`
  if (status.movedOrphans > 0) text += ` · ${t('sync.moved', { n: status.movedOrphans, tab: status.movedOrphansTab ?? t('sync.defaultTab') })}`
  return text
}

/**
 * What the bar shows: the run's phase, else the background photo counter; null = no bar.
 * @param {Pick<import('../sync/engine.js').SyncStatus, 'progress'|'photoDownloads'>} status
 * @returns {{phase:string, done:number, total:number|null}|null}
 */
export function syncProgress(status) {
  const p = status.progress
  if (p) return { phase: p.phase, done: p.done, total: p.total ?? null }
  const d = status.photoDownloads
  if (d && d.total > 0) return { phase: 'download-photos', done: d.done, total: d.total }
  return null
}

const PHASE_TEXT = {
  'upload-photos': 'sync.progress.uploadPhotos', push: 'sync.progress.push', pull: 'sync.progress.pull', 'download-photos': 'sync.progress.photos',
}
const determinate = (p) => p.total !== null && p.total > 0 && !!PHASE_TEXT[p.phase]

/** "Invio foto 2 di 5"; a phase with no total yet gets its name only. */
export function progressText(p) {
  if (!determinate(p)) return t(p.phase === 'pull' ? 'sync.progress.pullWaiting' : 'sync.syncing')
  return t(PHASE_TEXT[p.phase], { n: Math.min(p.done, p.total), m: p.total })
}

const busy = () => syncStatus.state === 'syncing' || !!syncProgress(syncStatus)

// The phase text on screen is hidden from screen readers (it changes on every tick): a single live
// region outside the re-rendered screen says it once per phase.
let live = null
let spokenPhase = null
function liveRegion() {
  if (!live?.isConnected) {
    live = document.createElement('p')
    live.className = 'sr'
    live.setAttribute('aria-live', 'polite')
    document.body.append(live)
  }
  return live
}
function announce(p) {
  const phase = p?.phase ?? null
  if (phase === spokenPhase) return
  spokenPhase = phase
  if (phase) liveRegion().textContent = progressText(p)
}

/** Progress markup; widths are set afterwards through CSSOM (the CSP allows no inline styles). */
function progressHtml(p) {
  const text = esc(progressText(p))
  const values = determinate(p) ? ` aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${Math.min(p.done, p.total)}"` : ''
  return `<div class="syncprog"><div class="track${determinate(p) ? '' : ' indeterminate'}" role="progressbar" aria-label="${text}"${values}><i></i></div>` +
    `<span class="syncphase" aria-hidden="true">${text}</span></div>`
}

/** The bar: the line as a button (tap = sync now), then the progress while there is any; '' outside a family. */
export function renderSyncLine() {
  if (!active) return ''
  const text = syncLineText(syncStatus, new Date(), syncStatus.deviceNames) || t('sync.syncing')
  const p = syncProgress(syncStatus)
  return `<div class="syncbar" aria-busy="${busy()}"><button type="button" class="syncline${syncStatus.state === 'removed' ? ' removed' : ''}" data-act="syncLine">${esc(text)}</button>${p ? progressHtml(p) : ''}</div>`
}

/** Bring a bar already on screen up to the current status. */
function patchBar(bar) {
  const line = bar.querySelector('.syncline')
  const text = syncLineText(syncStatus, new Date(), syncStatus.deviceNames) || t('sync.syncing')
  if (line.textContent !== text) line.textContent = text
  line.classList.toggle('removed', syncStatus.state === 'removed')
  bar.setAttribute('aria-busy', String(busy()))
  const p = syncProgress(syncStatus)
  const old = bar.querySelector('.syncprog')
  const track = old?.querySelector('.track')
  if (!p) old?.remove()
  else if (track && track.classList.contains('indeterminate') === !determinate(p)) {
    const label = progressText(p)
    track.setAttribute('aria-label', label)
    if (determinate(p)) {
      track.setAttribute('aria-valuemax', String(p.total))
      track.setAttribute('aria-valuenow', String(Math.min(p.done, p.total)))
    }
    old.querySelector('.syncphase').textContent = label
  } else {
    old?.remove()
    bar.insertAdjacentHTML('beforeend', progressHtml(p))
  }
}

/** After a redraw or a status change: the banner shown or hidden, its fill width, the phase said aloud. */
export function paintSyncLine(_root) {
  updateBanner()
  const p = active ? syncProgress(syncStatus) : null
  const fill = document.querySelector('#syncbanner .track:not(.indeterminate) > i')
  if (fill && p) fill.style.width = `${Math.round((100 * Math.min(p.done, p.total)) / p.total)}%`
  announce(p)
}

/** A progress tick: same as a status change (the banner lives outside the redrawn screen). */
export const patchSyncLine = paintSyncLine

const PATCH_MS = 100 // at most 10 repaints a second, however fast the counters move
let patchTimer = null
let lastPatch = 0
/** Throttled `patchSyncLine`: the latest status is painted, at most every 100 ms. */
export function scheduleSyncLinePatch(root) {
  if (patchTimer) return
  patchTimer = setTimeout(() => {
    patchTimer = null
    lastPatch = Date.now()
    patchSyncLine(root)
  }, Math.max(0, lastPatch + PATCH_MS - Date.now()))
}

const THRESHOLD = 70

/** Touches that belong to another gesture: viewer swipes, dialogs and the menu, selection mode. */
const ignored = (e) =>
  store.selected.size > 0 || !!e.target?.closest?.('#viewer, dialog') ||
  !!document.querySelector('dialog[open], #viewer:not([hidden])')

const MIN_SPIN_MS = 600 // a sync that ends at once still shows it was done

/** How far the indicator follows the finger: half the pull, slowing down, at most 80 px. */
export const pullOffset = (dy) => (dy <= 0 ? 0 : 80 * (1 - Math.exp(-dy / 140)))

/** The round indicator under the status bar; made on first use. */
function indicator() {
  let el = document.querySelector('.ptr')
  if (!el) {
    el = document.createElement('div')
    el.className = 'ptr'
    el.setAttribute('aria-hidden', 'true')
    el.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>'
    document.body.append(el)
  }
  return el
}

/** Pull down from the top of `scrollEl` past 70 px (mostly vertical), then release: `onRefresh()`. */
export function initPullToRefresh(scrollEl, onRefresh) {
  let start = null
  let dx = 0
  let dy = 0
  let ready = false
  let spinning = false
  const paint = (el, offset, turn) => {
    el.style.transform = `translate(-50%, ${offset}px) rotate(${turn}deg)`
    el.style.opacity = String(Math.min(1, offset / 40))
  }
  const retract = () => {
    const el = document.querySelector('.ptr')
    if (!el) return
    el.classList.remove('dragging', 'ready', 'spin')
    paint(el, 0, 0)
  }
  const reset = () => {
    start = null; dx = 0; dy = 0; ready = false
    if (!spinning) retract()
  }
  scrollEl.addEventListener('touchstart', (e) => {
    reset()
    if (scrollEl.scrollTop <= 0 && e.touches.length === 1 && !ignored(e)) start = { x: e.touches[0].clientX ?? 0, y: e.touches[0].clientY }
  }, { passive: true })
  scrollEl.addEventListener('touchmove', (e) => {
    if (!start) return
    if (e.touches.length !== 1 || ignored(e)) return reset()
    dx = (e.touches[0].clientX ?? 0) - start.x
    dy = e.touches[0].clientY - start.y
    if (spinning) return
    const pulling = dy > 0 && Math.abs(dy) > Math.abs(dx) && scrollEl.scrollTop <= 0
    const el = indicator()
    el.classList.add('dragging')
    paint(el, pulling ? pullOffset(dy) : 0, pulling ? dy * 1.6 : 0)
    const now = pulling && dy >= THRESHOLD
    if (now && !ready) tick('light')
    ready = now
    el.classList.toggle('ready', ready)
  }, { passive: true })
  scrollEl.addEventListener('touchend', () => {
    const go = !!start && dy >= THRESHOLD && Math.abs(dy) > Math.abs(dx) && scrollEl.scrollTop <= 0
    if (go && !spinning) {
      spinning = true
      const el = indicator()
      el.classList.remove('dragging', 'ready')
      el.classList.add('spin')
      paint(el, pullOffset(THRESHOLD), 0)
      const started = Date.now()
      let run
      try { run = onRefresh() } catch { run = null }
      Promise.resolve(run)
        .catch(() => {}) // the status line tells what went wrong
        .then(() => new Promise((r) => setTimeout(r, Math.max(0, MIN_SPIN_MS - (Date.now() - started)))))
        .then(() => { spinning = false; retract() })
    }
    reset()
  }, { passive: true })
  scrollEl.addEventListener('touchcancel', reset, { passive: true })
}
