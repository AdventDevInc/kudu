import { hasMainWorkInFlight } from './main-work'

/**
 * Counts user-visible work in progress (scans, cleans, fixes, cloud-agent commands) so the
 * app updater can hold a restart until the app is idle instead of killing a task mid-way
 * (#661). Deliberately separate from main-work's counter, which drives the scheduler's
 * orphaned-run lock and must only see mutations; `isAppBusy` consults both.
 */
let active = 0
let lastActiveAt: number | null = null

/** Marks the start of an activity; call the returned function (idempotent) when it ends. */
export function beginActivity(): () => void {
  active++
  lastActiveAt = Date.now()
  let ended = false
  return () => {
    if (ended) return
    ended = true
    active--
    lastActiveAt = Date.now()
  }
}

export function trackActivity<T>(work: () => T | Promise<T>): Promise<T> {
  const end = beginActivity()
  try {
    return Promise.resolve(work()).finally(end)
  } catch (err) {
    end()
    return Promise.reject(err)
  }
}

/**
 * True while any tracked activity or main-process mutation is running, or — with `quietMs` —
 * if the last activity ended less than `quietMs` ago.
 */
export function isAppBusy(quietMs = 0): boolean {
  if (active > 0 || hasMainWorkInFlight()) return true
  return quietMs > 0 && lastActiveAt !== null && Date.now() - lastActiveAt < quietMs
}
