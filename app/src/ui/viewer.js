// Full-screen photo viewer. Lives on <body> (like dialogs) so main-screen re-renders never touch it.
// Gestures use Pointer Events on one surface with touch-action:none; the math is in gesture.js.
import { getPhoto } from '../db.js'
import { store, rotateAndEdit } from '../store.js'
import { hooks } from './render.js'
import { openEditItem, reportError, openModal } from './dialogs.js'
import { closeIcon, rotateIcon, chevronLeftIcon, chevronRightIcon } from './icons.js'
import { viewerAction, idleRotation } from './rotation.js'
import { pinch, pinchLive, swipeIntent, stepIndex, containSize, refit, rubber, rubberPan, flingStep, releaseVelocity, dismissProgress, DOUBLE_TAP_SCALE, STOP_V } from './gesture.js'
import { t as tr, onLangChange } from '../i18n.js'
import { sinceText } from './since.js'  // `t` is the pan/zoom state here

const DOUBLE_TAP_MS = 300
const TAP_SLOP = 10

const hintText = () => tr(ids.length > 1 ? 'viewer.hintMany' : 'viewer.hintOne')

let dom = null
let ids = [], index = 0
let isOpen = false
let pushed = false // we added a history entry that is still on the stack
let expectPop = false // a popstate we caused with history.back()
let token = 0 // guards async photo loads against fast navigation
const urls = new Map() // photoId -> object URL, revoked on close
let vp = { w: 1, h: 1 }, content = { w: 1, h: 1 }
let t = { s: 1, x: 0, y: 0 }
const pointers = new Map()
let drag = null, base = null, lastTap = null
let rot = idleRotation() // pending rotation (see rotation.js); nothing is saved until Salva
let angle = 0 // degrees shown, keeps growing so a turn never spins back
let busy = false // encoding + saving a rotation
let fling = 0 // requestAnimationFrame id of a running fling
let samples = [] // last pointer positions, for the release velocity
let moving = false // a slide to the next photo or a close is animating
let release = () => {} // gives focus back and un-inerts the page (see openModal)

function ensureDom() {
  if (dom) return dom
  const el = document.createElement('div')
  el.id = 'viewer'
  el.hidden = true
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-modal', 'true')
  el.setAttribute('aria-label', tr('viewer.title'))
  el.innerHTML = `<div class="vbar"><div class="vhead"><span class="vlabel"></span><span class="vsince"></span></div><button type="button" class="vx" data-v="close" aria-label="${tr('common.close')}">${closeIcon}</button></div>
    <div class="stage"><img alt="" draggable="false"></div>
    <button type="button" class="vnav prev" data-v="prev" aria-label="${tr('viewer.prev')}">${chevronLeftIcon}</button>
    <button type="button" class="vnav next" data-v="next" aria-label="${tr('viewer.next')}">${chevronRightIcon}</button>
    <p class="vhint"></p>
    <p class="sr" data-live="pos" aria-live="polite"></p><p class="sr" data-live="state" aria-live="polite"></p>
    <div class="vbot"><button type="button" data-v="rotate">${rotateIcon}<span>${tr('common.rotate')}</span></button><button type="button" class="n" data-v="edit">${tr('common.edit')}</button><button type="button" class="n vclose" data-v="close">${tr('common.close')}</button><button type="button" class="p" data-v="cancel">${tr('common.cancel')}</button><button type="button" class="p vclose" data-v="save">${tr('common.save')}</button></div>`
  document.body.append(el)
  dom = { el, prev: el.querySelector('.prev'), next: el.querySelector('.next'), pos: el.querySelector('[data-live="pos"]'), state: el.querySelector('[data-live="state"]'), label: el.querySelector('.vlabel'), since: el.querySelector('.vsince'), hint: el.querySelector('.vhint'), stage: el.querySelector('.stage'), img: el.querySelector('img') }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]')
    if (!b) return
    if (busy) return
    const v = b.dataset.v
    if (v === 'close' || v === 'rotate' || v === 'save' || v === 'cancel') return run(v)
    if (v === 'prev' || v === 'next') return step(v)
    const id = ids[index]
    close() // hide first: the edit dialog replaces the viewer
    openEditItem(id)
  })
  const s = dom.stage
  s.addEventListener('pointerdown', onDown)
  s.addEventListener('pointermove', onMove)
  s.addEventListener('pointerup', (e) => onUp(e, true))
  s.addEventListener('pointercancel', (e) => onUp(e, false))
  dom.img.addEventListener('load', () => {
    content = containSize(vp.w, vp.h, dom.img.naturalWidth, dom.img.naturalHeight)
    dom.img.style.opacity = ''
  })
  // Rotating the phone or resizing the window changes the stage: recompute size and pan bounds.
  const onResize = () => {
    if (!isOpen) return
    const r = dom.stage.getBoundingClientRect()
    vp = { w: r.width, h: r.height }
    content = containSize(vp.w, vp.h, dom.img.naturalWidth, dom.img.naturalHeight)
    setT(refit(t, vp, content), true)
  }
  window.addEventListener('resize', onResize)
  window.addEventListener('orientationchange', onResize)
  document.addEventListener('keydown', (e) => {
    if (!isOpen) return
    if (e.key === 'Escape') { e.preventDefault(); if (!busy) run('close') }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? 'prev' : 'next') }
  })
  window.addEventListener('popstate', () => {
    if (expectPop) { expectPop = false; return }
    if (isOpen) { pushed = false; teardown() } // Android back
  })
  // The viewer is built once (it owns window listeners): relabel in place on a language change.
  onLangChange(() => {
    el.setAttribute('aria-label', dom.label.textContent || tr('viewer.title'))
    dom.prev.setAttribute('aria-label', tr('viewer.prev'))
    dom.next.setAttribute('aria-label', tr('viewer.next'))
    el.querySelector('.vx').setAttribute('aria-label', tr('common.close'))
    el.querySelector('[data-v="edit"]').textContent = tr('common.edit')
    el.querySelector('[data-v="rotate"] span').textContent = tr('common.rotate')
    el.querySelector('.n.vclose').textContent = tr('common.close')
    el.querySelector('[data-v="cancel"]').textContent = tr('common.cancel')
    el.querySelector('[data-v="save"]').textContent = tr('common.save')
    if (isOpen) dom.hint.textContent = hintText()
    const cur = isOpen && store.items.find((x) => x.id === ids[index])
    if (cur) dom.since.textContent = sinceText(cur)
  })
  return dom
}

// While a rotation is pending the image is turned about its centre and scaled to fit the stage.
const rotTransform = () => {
  const odd = (angle / 90) % 2 !== 0
  const c = containSize(vp.w, vp.h, dom.img.naturalWidth || 1, dom.img.naturalHeight || 1)
  const k = odd ? Math.min(vp.w / c.h, vp.h / c.w) : 1
  return `rotate(${angle}deg) scale(${k})`
}
const draw = (x = t.x, y = t.y, s = t.s) => { dom.img.style.transform = rot.active ? rotTransform() : `translate(${x}px,${y}px) scale(${s})` }

function exitPending(snap = true) {
  rot = idleRotation()
  angle = 0
  dom.el.classList.remove('pending')
  dom.state.textContent = ''
  refreshNav()
  setT({ s: 1, x: 0, y: 0 }, snap)
}

/** Controls that are hidden or off in the current state must not hold focus (it would drop to <body>). */
function keepFocusInside() {
  if (!isOpen) return
  const a = document.activeElement
  const stuck = !dom.el.contains(a) || a.disabled || a.hidden || a.classList.contains(rot.active ? 'n' : 'p')
  if (!stuck) return
  const next = [dom.next, dom.prev].find((b) => !b.hidden && !b.disabled)
  ;(next ?? dom.el.querySelector('[data-v="rotate"]')).focus({ preventScroll: true })
}

/** Feed an event to the pending-rotation rules and carry out the effects. */
function run(event) {
  if (busy) return
  const r = viewerAction(rot, event)
  rot = r.state
  for (const fx of r.effects) {
    if (fx === 'resetZoom') {
      const b = dom.stage.getBoundingClientRect()
      vp = { w: b.width, h: b.height }
      t = { s: 1, x: 0, y: 0 }
      dom.el.classList.add('pending')
      dom.state.textContent = tr('viewer.pending')
      refreshNav()
    } else if (fx === 'turn') {
      angle += 90
      dom.img.classList.add('snap')
      draw()
    } else if (fx === 'discard') exitPending()
    else if (fx === 'close') close(true)
    else if (fx === 'commit') commitRotation()
  }
}
const allowed = (event) => viewerAction(rot, event).effects.includes(event)

async function commitRotation() {
  const id = ids[index]
  const it = store.items.find((x) => x.id === id)
  if (!it) return exitPending()
  busy = true
  dom.el.classList.add('busy')
  try {
    const oldId = it.photoId
    // Read, rotate and save inside the store's queue (serialised with other edits); a gone source
    // comes back as an error ("rotate-missing" -> rotate.missingPhoto) and the rotation stays pending.
    const failure = await rotateAndEdit(id, {}, rot.turns)
    if (failure) throw failure
    const old = urls.get(oldId)
    if (old) { URL.revokeObjectURL(old); urls.delete(oldId) }
    if (isOpen && ids[index] === id) { exitPending(false); show(index) } // no snap: the old image must not spin back; stay on the item, show the new photo
  } catch (e) { reportError(e) } // stay pending so the user can retry or cancel
  finally { busy = false; dom.el.classList.remove('busy') }
}
function setT(next, snap = false) {
  t = next
  dom.img.classList.toggle('snap', snap)
  draw()
}
const rel = (p) => {
  const r = dom.stage.getBoundingClientRect()
  return { x: p.x - (r.left + r.width / 2), y: p.y - (r.top + r.height / 2) }
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const canAnimate = (el) => typeof el.animate === 'function' && !reducedMotion()
/** 0 -> 1 while the photo is dragged down: the backdrop and the controls fade (styles.css). */
const setDismiss = (p) => dom.el.style.setProperty('--dismiss', String(p))

function stopFling() {
  if (fling) cancelAnimationFrame(fling)
  fling = 0
}
/** Let a zoomed photo glide on after a quick pan, slowing down, stopping at its edges. */
function startFling(v) {
  let st = { x: t.x, y: t.y, vx: v.x, vy: v.y }
  let last = performance.now()
  const frame = (now) => {
    st = flingStep(st, Math.min(now - last, 50), t.s, vp, content)
    last = now
    setT({ s: t.s, x: st.x, y: st.y })
    fling = st.done ? 0 : requestAnimationFrame(frame)
  }
  fling = requestAnimationFrame(frame)
}

/** The grid tile of an item, if it is on screen: the viewer opens from it and closes back into it. */
function tileOf(id) {
  const img = document.querySelector(`#app .item[data-id="${CSS.escape(id)}"] img`)
  if (!img) return null
  const r = img.getBoundingClientRect()
  return r.width && r.bottom > 0 && r.top < window.innerHeight ? r : null
}
/** Transform that puts the stage over a tile rectangle. */
function toTile(a) {
  const r = dom.stage.getBoundingClientRect()
  const k = Math.max(a.width / r.width, a.height / r.height)
  return `translate(${a.left + a.width / 2 - (r.left + r.width / 2)}px, ${a.top + a.height / 2 - (r.top + r.height / 2)}px) scale(${k})`
}
const EASE = 'cubic-bezier(.2, .8, .2, 1)'

/** Next / previous with a slide: the photo leaves the way the finger went. */
function slide(dir) {
  if (!canAnimate(dom.img)) return step(dir)
  moving = true
  dom.img.classList.add('snap')
  draw(dir === 'next' ? -vp.w : vp.w, 0, 1)
  setTimeout(() => { moving = false; step(dir) }, 170)
}

/** Dragged down far enough: the photo drops away, then the viewer closes. */
function dismiss() {
  moving = true
  dom.img.classList.add('snap')
  draw(0, vp.h, 0.8)
  setDismiss(1)
  setTimeout(() => { moving = false; close() }, canAnimate(dom.img) ? 180 : 0)
}

async function show(i) {
  const d = dom
  index = i
  const my = ++token
  const it = store.items.find((x) => x.id === ids[i])
  d.label.textContent = it?.label || ''
  d.since.textContent = it ? sinceText(it) : ''
  d.el.setAttribute('aria-label', it?.label || tr('viewer.title'))
  d.pos.textContent = tr('viewer.position', { label: it?.label || tr('common.unnamed'), n: i + 1, total: ids.length })
  refreshNav()
  stopFling()
  setT({ s: 1, x: 0, y: 0 })
  content = vp
  d.img.style.opacity = '0' // fades in once loaded (load listener)
  d.img.removeAttribute('src')
  if (!it) return
  try {
    let url = urls.get(it.photoId)
    if (!url) {
      const blob = await getPhoto(store.db, it.photoId)
      if (!blob) return
      if (!isOpen) return
      url = urls.get(it.photoId) // a faster duplicate load (a->b->a swipe) may have won meanwhile
      if (!url) { url = URL.createObjectURL(blob); urls.set(it.photoId, url) }
    }
    if (my === token) d.img.src = url
  } catch (e) { reportError(e) }
}

/** Previous / next buttons: shown for several items, off at the ends and while a rotation is pending. */
function refreshNav() {
  const many = ids.length > 1
  for (const [b, dir] of [[dom.prev, 'prev'], [dom.next, 'next']]) {
    b.hidden = !many
    const off = rot.active || stepIndex(index, dir, ids.length) === null
    b.disabled = off
  }
  keepFocusInside()
}

/** Go to the previous / next item (buttons, arrow keys, swipes). */
function step(dir) {
  if (busy || moving || !allowed('swipe')) return
  const j = stepIndex(index, dir, ids.length)
  if (j !== null) show(j)
}

/** @param {string[]} itemIds the swipe list in display order (selected items, or one section) @param {string} startId */
export function openViewer(itemIds, startId) {
  if (isOpen || !itemIds.length) return
  const d = ensureDom()
  ids = itemIds
  isOpen = true
  d.hint.textContent = hintText()
  d.el.hidden = false
  release = openModal(d.el)
  const r = d.stage.getBoundingClientRect()
  vp = { w: r.width, h: r.height }
  history.pushState({ arViewer: true }, '')
  pushed = true
  setDismiss(0)
  show(Math.max(0, ids.indexOf(startId)))
  // Grows out of the tile that was tapped.
  const from = canAnimate(d.stage) && tileOf(startId)
  if (from) {
    d.stage.animate([{ transform: toTile(from) }, { transform: 'none' }], { duration: 260, easing: EASE })
    d.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
  }
}

function teardown() {
  if (!isOpen) return
  isOpen = false
  token++
  dom.state.textContent = ''
  dom.el.hidden = true
  dom.img.removeAttribute('src')
  for (const u of urls.values()) URL.revokeObjectURL(u)
  urls.clear()
  pointers.clear()
  stopFling()
  moving = false
  drag = base = lastTap = null
  rot = idleRotation()
  angle = 0
  dom.el.classList.remove('pending', 'busy')
  release()
}

/**
 * Close from the UI; popping our history entry keeps no stray entry behind.
 * animate: shrink back into the item's tile when it is on screen (not when another dialog takes
 * over, like Edit: focus must move to it at once).
 */
function close(animate = false) {
  const done = () => {
    teardown()
    if (pushed) { pushed = false; expectPop = true; history.back() }
  }
  const to = animate && canAnimate(dom.stage) && tileOf(ids[index])
  if (!to) return done()
  moving = true
  setT({ s: 1, x: 0, y: 0 })
  dom.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' })
  const a = dom.stage.animate([{ transform: 'none' }, { transform: toTile(to) }], { duration: 220, easing: EASE })
  a.finished.then(done, done).finally(() => { for (const x of dom.el.getAnimations?.() ?? []) x.cancel() })
}

function onDown(e) {
  if (moving) return
  stopFling()
  samples = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }]
  dom.stage.setPointerCapture?.(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const r = dom.stage.getBoundingClientRect()
  vp = { w: r.width, h: r.height }
  if (pointers.size === 2 && !rot.active) {
    const [a, b] = [...pointers.values()]
    base = { t: { ...t }, mid: rel(mid(a, b)), dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 }
    if (drag) drag.multi = true
  } else if (pointers.size === 1) {
    drag = { sx: e.clientX, sy: e.clientY, t0: { ...t }, moved: false, multi: false, axis: null }
  }
}

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

function onMove(e) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY })
  if (samples.length > 8) samples.shift()
  if (rot.active) return // no pan / pinch / follow while a rotation is pending
  if (pointers.size >= 2 && base) {
    const [a, b] = [...pointers.values()]
    const ratio = (Math.hypot(a.x - b.x, a.y - b.y) || 1) / base.dist
    setT(pinchLive(base.t, base.mid, rel(mid(a, b)), ratio, vp, content)) // elastic at the limits
    return
  }
  if (!drag) return
  const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy
  if (Math.hypot(dx, dy) > TAP_SLOP) drag.moved = true
  if (t.s > 1) { setT({ s: t.s, ...rubberPan(drag.t0.x + dx, drag.t0.y + dy, t.s, vp, content) }); return }
  if (drag.multi) return
  // At 1x the photo follows the finger along one axis, chosen by the first movement.
  if (!drag.axis && drag.moved) drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
  if (drag.axis === 'x') {
    const can = allowed('swipe') && stepIndex(index, dx < 0 ? 'next' : 'prev', ids.length) !== null
    draw(can ? dx : rubber(dx, 0, 0, vp.w), 0, 1) // no photo that way: it resists
  } else if (drag.axis === 'y') {
    const down = Math.max(0, dy)
    const p = dismissProgress(down, vp.h)
    draw(dx * 0.4, down, 1 - p * 0.2)
    setDismiss(p)
  }
}

function onUp(e, ok) {
  if (!pointers.delete(e.pointerId)) return
  if (pointers.size === 1) { // pinch -> pan: continue from the remaining finger
    const p = [...pointers.values()][0]
    drag = { sx: p.x, sy: p.y, t0: { ...t }, moved: true, multi: true }
    base = null
    return
  }
  if (pointers.size > 0 || !drag) return
  const d = drag
  drag = base = null
  if (d.multi) { // a pinch ended: settle inside the limits it stretched past
    if (rot.active) return
    const r = refit(t, vp, content)
    return setT(r.s <= 1.02 ? { s: 1, x: 0, y: 0 } : r, true)
  }
  const dx = e.clientX - d.sx, dy = e.clientY - d.sy
  const v = releaseVelocity(samples, e.timeStamp)
  if (t.s > 1) { // zoomed: a pan ended
    const r = refit(t, vp, content)
    if (r.x !== t.x || r.y !== t.y) return setT(r, true) // pulled past an edge: spring back
    if (ok && d.moved && Math.hypot(v.x, v.y) > STOP_V * 5) return startFling(v)
    if (ok && !d.moved) return allowed('zoom') ? tap(e) : undefined
    return
  }
  const intent = ok ? swipeIntent(d.axis === 'y' ? 0 : dx, d.axis === 'x' ? 0 : dy, t.s, v) : null
  if (intent === 'close' && allowed('close')) return dismiss()
  if ((intent === 'next' || intent === 'prev') && allowed('swipe')) {
    if (stepIndex(index, intent, ids.length) !== null) return slide(intent)
  }
  if (ok && !d.moved) return allowed('zoom') ? tap(e) : undefined
  setT({ ...t }, true) // snap back from the follow offset
  dom.el.classList.add('settle')
  setDismiss(0)
  setTimeout(() => dom.el.classList.remove('settle'), 200)
}

function tap(e) {
  const p = { x: e.clientX, y: e.clientY }
  const prev = lastTap
  lastTap = { time: e.timeStamp, ...p }
  if (!prev || e.timeStamp - prev.time > DOUBLE_TAP_MS || Math.hypot(p.x - prev.x, p.y - prev.y) > 30) return
  lastTap = null
  if (t.s > 1) return setT({ s: 1, x: 0, y: 0 }, true)
  const f = rel(p)
  setT(pinch(t, f, f, DOUBLE_TAP_SCALE, vp, content), true)
}

export function initViewer() {
  // A reload while the viewer was open leaves its entry as the current one: neutralise it,
  // so a later popstate is not mistaken for ours.
  if (history.state?.arViewer) history.replaceState(null, '')
  hooks.onOpenViewer = openViewer
  hooks.onEdit = (id) => openEditItem(id)
}
