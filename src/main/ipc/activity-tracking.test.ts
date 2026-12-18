import { beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const handle = vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
  handlers.set(channel, listener)
})
vi.mock('electron', () => ({ ipcMain: { handle } }))

describe('registerWithActivityTracking', () => {
  beforeEach(() => {
    vi.resetModules()
    handlers.clear()
    handle.mockClear()
  })

  it('tracks busy channels for the life of the handler and leaves others untouched', async () => {
    const { ipcMain } = await import('electron')
    const { registerWithActivityTracking } = await import('./activity-tracking')
    const { isAppBusy } = await import('../services/app-activity')
    let finish!: (value: string) => void
    const quick = (): string => 'quick'
    registerWithActivityTracking(
      () => {
        ipcMain.handle('slow:clean', (_e, arg) => {
          expect(arg).toBe('payload')
          return new Promise<string>((resolve) => (finish = resolve))
        })
        ipcMain.handle('fast:read', quick)
      },
      new Set(['slow:clean'])
    )
    expect(ipcMain.handle).toBe(handle)
    expect(handlers.get('fast:read')).toBe(quick)

    const result = handlers.get('slow:clean')!({}, 'payload') as Promise<string>
    expect(isAppBusy()).toBe(true)
    finish('done')
    await expect(result).resolves.toBe('done')
    expect(isAppBusy()).toBe(false)
  })

  it('restores ipcMain.handle even if registration throws', async () => {
    const { ipcMain } = await import('electron')
    const { registerWithActivityTracking } = await import('./activity-tracking')
    expect(() =>
      registerWithActivityTracking(() => {
        throw new Error('register failed')
      })
    ).toThrow('register failed')
    expect(ipcMain.handle).toBe(handle)
  })

  it('covers the cleaner, registry, malware and updater mutations', async () => {
    const { BUSY_IPC_CHANNELS } = await import('./activity-tracking')
    const { IPC } = await import('../../shared/channels')
    for (const channel of [
      IPC.SYSTEM_SCAN,
      IPC.SYSTEM_CLEAN,
      IPC.BROWSER_CLEAN,
      IPC.REGISTRY_FIX,
      IPC.MALWARE_SCAN,
      IPC.SHREDDER_SHRED,
      IPC.SOFTWARE_UPDATE_RUN
    ]) {
      expect(BUSY_IPC_CHANNELS.has(channel)).toBe(true)
    }
    expect(BUSY_IPC_CHANNELS.has(IPC.UPDATER_INSTALL)).toBe(false)
  })
})
