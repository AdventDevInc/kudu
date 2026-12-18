import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('app activity tracker', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useRealTimers()
  })

  it('is busy while tracked work runs and idle after it settles, even on failure', async () => {
    const { trackActivity, isAppBusy } = await import('./app-activity')
    expect(isAppBusy()).toBe(false)
    let finish!: () => void
    const ok = trackActivity(() => new Promise<void>((resolve) => (finish = resolve)))
    const failed = trackActivity(() => Promise.reject(new Error('boom')))
    expect(isAppBusy()).toBe(true)
    await expect(failed).rejects.toThrow('boom')
    expect(isAppBusy()).toBe(true)
    finish()
    await ok
    expect(isAppBusy()).toBe(false)
  })

  it('releases when the work throws synchronously', async () => {
    const { trackActivity, isAppBusy } = await import('./app-activity')
    await expect(
      trackActivity(() => {
        throw new Error('sync')
      })
    ).rejects.toThrow('sync')
    expect(isAppBusy()).toBe(false)
  })

  it('ignores a repeated end call so the counter cannot go negative', async () => {
    const { beginActivity, isAppBusy } = await import('./app-activity')
    const endA = beginActivity()
    const endB = beginActivity()
    endA()
    endA()
    expect(isAppBusy()).toBe(true)
    endB()
    expect(isAppBusy()).toBe(false)
  })

  it('stays busy for the quiet period after the last activity', async () => {
    vi.useFakeTimers()
    const { beginActivity, isAppBusy } = await import('./app-activity')
    expect(isAppBusy(60_000)).toBe(false)
    beginActivity()()
    expect(isAppBusy(60_000)).toBe(true)
    expect(isAppBusy()).toBe(false)
    vi.advanceTimersByTime(60_000)
    expect(isAppBusy(60_000)).toBe(false)
    vi.useRealTimers()
  })

  it('counts main-process mutations tracked by main-work', async () => {
    const { isAppBusy } = await import('./app-activity')
    const { trackMainWork } = await import('./main-work')
    let finish!: () => void
    const work = trackMainWork(new Promise<void>((resolve) => (finish = resolve)))
    expect(isAppBusy()).toBe(true)
    finish()
    await work
    expect(isAppBusy()).toBe(false)
  })
})
