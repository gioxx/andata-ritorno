// Pure zoom/pan/swipe math for the viewer. The image fills the stage with object-fit:contain
// and is transformed around the stage centre, so all points are relative to that centre.

export const MIN_SCALE = 1
export const MAX_SCALE = 5
export const DOUBLE_TAP_SCALE = 2.5
const SWIPE_X = 60
const SWIPE_DOWN = 80

export const clampScale = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))

/** Size of an image of `iw`x`ih` shown with object-fit:contain in a `vw`x`vh` box. */
export function containSize(vw, vh, iw, ih) {
  if (!iw || !ih) return { w: vw, h: vh }
  const r = Math.min(vw / iw, vh / ih)
  return { w: iw * r, h: ih * r }
}

/** Keep the zoomed image covering the stage: pan is limited to what overflows it. */
export function clampPan(x, y, scale, vp, content) {
  const mx = Math.max(0, (content.w * scale - vp.w) / 2)
  const my = Math.max(0, (content.h * scale - vp.h) / 2)
  return { x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) }
}

/** Re-fit a transform after the stage or image size changed: scale stays in range, pan stays covered. */
export function refit(tf, vp, content) {
  const s = clampScale(tf.s)
  return { s, ...clampPan(tf.x, tf.y, s, vp, content) }
}

/**
 * New transform when the gesture midpoint moves `from` -> `to` and the pinch distance is
 * multiplied by `ratio`; the content point under `from` ends up under `to`.
 * A double tap is the special case from === to.
 * @param {{s:number,x:number,y:number}} start
 */
export function pinch(start, from, to, ratio, vp, content) {
  const s = clampScale(start.s * ratio)
  const k = s / start.s
  const x = to.x - (from.x - start.x) * k
  const y = to.y - (from.y - start.y) * k
  return { s, ...clampPan(x, y, s, vp, content) }
}

/** A quick flick counts as a swipe even when short: px per ms, and at least this far. */
const FLICK_V = 0.5
const FLICK_MIN = 24

/**
 * What a finished one-finger drag means. Only at 1x: zoomed in, drags pan instead.
 * @param {{x:number,y:number}} [v] release velocity in px/ms (a flick)
 */
export function swipeIntent(dx, dy, scale, v = { x: 0, y: 0 }) {
  if (scale > MIN_SCALE) return null
  const horizontal = Math.abs(dx) > Math.abs(dy)
  if (horizontal && (Math.abs(dx) >= SWIPE_X || (Math.abs(dx) >= FLICK_MIN && Math.abs(v.x) >= FLICK_V && Math.sign(v.x) === Math.sign(dx)))) return dx < 0 ? 'next' : 'prev'
  if (!horizontal && dy > 0 && (dy >= SWIPE_DOWN || (dy >= FLICK_MIN && v.y >= FLICK_V))) return 'close'
  return null
}

/**
 * Past a limit the image still follows the finger, but less and less (like iOS scroll views).
 * @param {number} v wanted value @param {number} min @param {number} max @param {number} dim size
 *   that sets how stiff the band is (the stage width or height)
 */
export function rubber(v, min, max, dim) {
  if (v >= min && v <= max) return v
  const edge = v < min ? min : max
  const over = Math.abs(v - edge)
  const give = (1 - 1 / (over * 0.55 / Math.max(dim, 1) + 1)) * dim
  return edge + Math.sign(v - edge) * give
}

/** Pan while dragging a zoomed image: free inside the bounds, elastic past them. */
export function rubberPan(x, y, scale, vp, content) {
  const mx = Math.max(0, (content.w * scale - vp.w) / 2)
  const my = Math.max(0, (content.h * scale - vp.h) / 2)
  return { x: rubber(x, -mx, mx, vp.w), y: rubber(y, -my, my, vp.h) }
}

/** Scale while pinching: a little below 1x and above the maximum, with resistance. */
export function rubberScale(s) {
  return rubber(s, MIN_SCALE, MAX_SCALE, 1)
}

/** Live pinch: like pinch(), but elastic at the limits; refit() settles it on release. */
export function pinchLive(start, from, to, ratio, vp, content) {
  const s = rubberScale(start.s * ratio)
  const k = s / start.s
  return { s, ...rubberPan(to.x - (from.x - start.x) * k, to.y - (from.y - start.y) * k, s, vp, content) }
}

/** Friction per 16 ms frame of a fling, and the speed (px/ms) where it stops. */
export const FRICTION = 0.94
export const STOP_V = 0.02

/**
 * One frame of a fling: move by the velocity, slow down, stop at the bounds.
 * @returns {{x:number,y:number,vx:number,vy:number,done:boolean}}
 */
export function flingStep(state, dt, scale, vp, content) {
  const k = Math.pow(FRICTION, dt / 16)
  let { x, y, vx, vy } = state
  x += vx * dt; y += vy * dt
  vx *= k; vy *= k
  const c = clampPan(x, y, scale, vp, content)
  if (c.x !== x) vx = 0 // hit the edge: that axis stops
  if (c.y !== y) vy = 0
  const done = Math.hypot(vx, vy) < STOP_V
  return { x: c.x, y: c.y, vx, vy, done }
}

/**
 * Release velocity from the last move samples (time in ms): only the final ~100 ms count, so a
 * drag that stopped before lifting the finger does not fling.
 * @param {{t:number,x:number,y:number}[]} samples
 */
export function releaseVelocity(samples, now) {
  const recent = samples.filter((p) => now - p.t <= 100)
  if (recent.length < 2) return { x: 0, y: 0 }
  const a = recent[0], b = recent[recent.length - 1]
  const dt = Math.max(b.t - a.t, 1)
  return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt }
}

/** 0 -> 1 while the photo is dragged down to close: the backdrop fades and the photo shrinks. */
export const dismissProgress = (dy, vh) => Math.min(1, Math.max(0, dy / Math.max(vh * 0.6, 1)))

/** Next index inside [0, n) or null at the ends (no wrap-around). */
export function stepIndex(i, dir, n) {
  const j = dir === 'next' ? i + 1 : i - 1
  return j >= 0 && j < n ? j : null
}
