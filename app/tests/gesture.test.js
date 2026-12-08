import { describe, it, expect } from 'vitest'
import { clampScale, containSize, clampPan, pinch, swipeIntent, stepIndex, rubber, rubberPan, rubberScale, pinchLive, flingStep, releaseVelocity, dismissProgress, MAX_SCALE } from '../src/ui/gesture.js'

const vp = { w: 400, h: 800 }
const content = containSize(400, 800, 1600, 1200) // landscape photo in a portrait stage

describe('gesture math', () => {
  it('clampScale limits to 1..5', () => {
    expect(clampScale(0.2)).toBe(1)
    expect(clampScale(3)).toBe(3)
    expect(clampScale(9)).toBe(5)
  })

  it('containSize fits the long side', () => {
    expect(content).toEqual({ w: 400, h: 300 })
    expect(containSize(400, 800, 0, 0)).toEqual({ w: 400, h: 800 })
  })

  it('clampPan is zero at 1x and bounded by the overflow when zoomed', () => {
    expect(clampPan(50, 50, 1, vp, content)).toEqual({ x: 0, y: 0 })
    // 2x: content 800x600 in 400x800 -> x overflow 200, y none (600 < 800)
    expect(clampPan(999, 999, 2, vp, content)).toEqual({ x: 200, y: 0 })
    expect(clampPan(-999, 5, 2, vp, content)).toEqual({ x: -200, y: 0 })
  })

  it('pinch clamps scale and keeps the focal point fixed', () => {
    const t = pinch({ s: 1, x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }, 2, vp, content)
    expect(t.s).toBe(2)
    expect(t.x).toBe(-100) // point 100px right of centre stays under the fingers
    expect(pinch({ s: 4, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 10, vp, content).s).toBe(5)
    expect(pinch({ s: 2, x: 100, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 0.1, vp, content)).toEqual({ s: 1, x: 0, y: 0 })
  })

  it('pinch pans with the midpoint', () => {
    const t = pinch({ s: 2, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 50, y: 0 }, 1, vp, content)
    expect(t).toEqual({ s: 2, x: 50, y: 0 })
  })

  it('swipeIntent: only at 1x, dominant axis, thresholds', () => {
    expect(swipeIntent(-80, 10, 1)).toBe('next')
    expect(swipeIntent(80, 10, 1)).toBe('prev')
    expect(swipeIntent(10, 120, 1)).toBe('close')
    expect(swipeIntent(10, -120, 1)).toBe(null) // swipe up does nothing
    expect(swipeIntent(30, 30, 1)).toBe(null)
    expect(swipeIntent(-200, 0, 2)).toBe(null)
  })

  it('stepIndex stays inside the section', () => {
    expect(stepIndex(0, 'prev', 3)).toBe(null)
    expect(stepIndex(0, 'next', 3)).toBe(1)
    expect(stepIndex(2, 'next', 3)).toBe(null)
  })
})

describe('refit', () => {
  it('re-clamps pan to the new bounds and keeps the scale in range', async () => {
    const { refit } = await import('../src/ui/gesture.js')
    const vp = { w: 100, h: 100 }
    expect(refit({ s: 2, x: 500, y: 500 }, vp, { w: 100, h: 50 })).toEqual({ s: 2, x: 50, y: 0 })
    expect(refit({ s: 9, x: 0, y: 0 }, vp, { w: 100, h: 100 }).s).toBe(5)
  })
})

describe('app-like physics', () => {
  const vp = { w: 400, h: 800 }, content = { w: 400, h: 600 }

  it('a flick is a swipe even when short; a slow short drag is not', () => {
    expect(swipeIntent(-30, 2, 1, { x: -0.8, y: 0 })).toBe('next')
    expect(swipeIntent(-30, 2, 1, { x: -0.1, y: 0 })).toBe(null)
    expect(swipeIntent(-30, 2, 1, { x: 0.8, y: 0 })).toBe(null) // flicked back the other way
    expect(swipeIntent(3, 30, 1, { x: 0, y: 0.9 })).toBe('close')
    expect(swipeIntent(3, 30, 2, { x: 0, y: 0.9 })).toBe(null) // zoomed: it is a pan
  })

  it('rubber band: free inside, resisting and never past the size outside', () => {
    expect(rubber(50, 0, 100, 400)).toBe(50)
    const out = rubber(300, 0, 100, 400)
    expect(out).toBeGreaterThan(100)
    expect(out).toBeLessThan(300)
    expect(rubber(100000, 0, 100, 400)).toBeLessThan(100 + 400)
    expect(rubber(-60, 0, 100, 400)).toBeLessThan(0)
    expect(rubber(-60, 0, 100, 400)).toBeGreaterThan(-60)
  })

  it('pinch and pan stretch past the limits while the fingers are down', () => {
    expect(rubberScale(0.5)).toBeGreaterThan(0.5)
    expect(rubberScale(0.5)).toBeLessThan(1)
    expect(rubberScale(MAX_SCALE * 2)).toBeGreaterThan(MAX_SCALE)
    const p = pinchLive({ s: 1, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 0.6, vp, content)
    expect(p.s).toBeLessThan(1)
    expect(p.s).toBeGreaterThan(0.6)
    const pan = rubberPan(1000, 0, 2, vp, content) // max pan at 2x is 200
    expect(pan.x).toBeGreaterThan(200)
    expect(pan.x).toBeLessThan(1000)
  })

  it('a fling slows down, stops at the edges and ends', () => {
    let st = { x: 0, y: 0, vx: 1, vy: 0 }
    const a = flingStep(st, 16, 2, vp, content)
    expect(a.x).toBeCloseTo(16)
    expect(a.vx).toBeLessThan(1)
    st = { x: 195, y: 0, vx: 2, vy: 0 }
    const b = flingStep(st, 16, 2, vp, content)
    expect(b.x).toBe(200) // the edge
    expect(b.vx).toBe(0)
    expect(b.done).toBe(true)
  })

  it('release velocity counts only the last moments of the drag', () => {
    const s = [{ t: 0, x: 0, y: 0 }, { t: 900, x: 100, y: 0 }, { t: 950, x: 150, y: 0 }, { t: 1000, x: 200, y: 0 }]
    expect(releaseVelocity(s, 1000)).toEqual({ x: 1, y: 0 })
    expect(releaseVelocity(s, 1500)).toEqual({ x: 0, y: 0 }) // held still before lifting
  })

  it('dismiss progress grows with the drag down and stays in 0..1', () => {
    expect(dismissProgress(0, 800)).toBe(0)
    expect(dismissProgress(240, 800)).toBeCloseTo(0.5)
    expect(dismissProgress(5000, 800)).toBe(1)
    expect(dismissProgress(-50, 800)).toBe(0)
  })
})
