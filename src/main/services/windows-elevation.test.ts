import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  app: {
    isPackaged: true,
    releaseSingleInstanceLock: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    exit: vi.fn(),
    quit: vi.fn()
  }
}))
vi.mock('electron', () => ({ app: mocks.app }))
vi.mock('child_process', () => ({ execFile: mocks.execFile }))
vi.mock('./exec-utf8', () => ({ psUtf8: (script: string) => script }))
vi.mock('./logger', () => ({ logError: vi.fn() }))

describe('Windows elevation handoff', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.app.isPackaged = true
    mocks.app.requestSingleInstanceLock.mockReturnValue(true)
    mocks.execFile.mockReset()
  })

  it('releases the lock before creating the elevated process and exits only after success', async () => {
    const { relaunchWindowsAsAdmin } = await import('./windows-elevation')
    mocks.execFile.mockImplementation((_exe, _args, _options, done) => {
      expect(mocks.app.releaseSingleInstanceLock).toHaveBeenCalledOnce()
      expect(mocks.app.exit).not.toHaveBeenCalled()
      done(null)
    })
    relaunchWindowsAsAdmin("C:\\Program Files\\O'Brien\\Kudu.exe")
    const [, args, options] = mocks.execFile.mock.calls[0]
    expect(args.at(-1)).toContain("$ErrorActionPreference = 'Stop'")
    expect(args.at(-1)).toContain("-FilePath 'C:\\Program Files\\O''Brien\\Kudu.exe' -Verb RunAs")
    expect(options).toEqual({ windowsHide: true })
    expect(mocks.app.exit).toHaveBeenCalledWith(0)
    expect(mocks.app.requestSingleInstanceLock).not.toHaveBeenCalled()
  })

  it('allows only one pending prompt and reclaims the lock on cancellation before retrying', async () => {
    const { relaunchWindowsAsAdmin } = await import('./windows-elevation')
    let finish!: (error: Error | null) => void
    mocks.execFile.mockImplementation((_exe, _args, _options, done) => {
      finish = done
    })
    relaunchWindowsAsAdmin('Kudu.exe')
    relaunchWindowsAsAdmin('Kudu.exe')
    expect(mocks.execFile).toHaveBeenCalledOnce()
    expect(mocks.app.exit).not.toHaveBeenCalled()
    finish(new Error('The operation was canceled by the user'))
    expect(mocks.app.requestSingleInstanceLock).toHaveBeenCalledOnce()
    expect(mocks.app.quit).not.toHaveBeenCalled()
    expect(mocks.app.exit).not.toHaveBeenCalled()
    relaunchWindowsAsAdmin('Kudu.exe')
    expect(mocks.execFile).toHaveBeenCalledTimes(2)
  })

  it('defers to another instance if it acquired the lock while UAC was open', async () => {
    const { relaunchWindowsAsAdmin } = await import('./windows-elevation')
    mocks.app.requestSingleInstanceLock.mockReturnValue(false)
    mocks.execFile.mockImplementation((_exe, _args, _options, done) => done(new Error('denied')))
    relaunchWindowsAsAdmin('Kudu.exe')
    expect(mocks.app.quit).toHaveBeenCalledOnce()
    expect(mocks.app.exit).not.toHaveBeenCalled()
  })

  it('reclaims the lock if process creation throws synchronously', async () => {
    const { relaunchWindowsAsAdmin } = await import('./windows-elevation')
    mocks.execFile.mockImplementation(() => {
      throw new Error('spawn failed')
    })
    relaunchWindowsAsAdmin('Kudu.exe')
    expect(mocks.app.requestSingleInstanceLock).toHaveBeenCalledOnce()
    expect(mocks.app.exit).not.toHaveBeenCalled()
  })
})
