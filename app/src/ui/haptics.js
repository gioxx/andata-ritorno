// Vibration feedback, in the native app only (the web's navigator.vibrate is coarse and often off).
import { isNative } from '../platform.js'

let native = null

/** @param {'light'|'medium'} [kind] */
export function tick(kind = 'light') {
  if (!isNative()) return
  ;(native ??= import('../native.js')).then((m) => m.haptic(kind)).catch(() => {})
}
