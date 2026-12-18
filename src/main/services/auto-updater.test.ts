import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const send = vi.fn()
const isDestroyed = vi.fn(() => false)
const isCrashed = vi.fn(() => false)
const healthySend = vi.fn()
const checkForUpdatesMock = vi.fn()
const onMock = vi.fn()
const markerExists = vi.hoisted(() => vi.fn().mockReturnValue(false))
vi.mock('node:fs', () => ({ existsSync: markerExists }))
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
const originalResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')

afterEach(() => {
  vi.unstubAllEnvs()
  Object.defineProperty(process, 'platform', originalPlatform)
  if (originalResources) Object.defineProperty(process, 'resourcesPath', originalResources)
  else delete (process as any).resourcesPath
})

vi.mock('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: {
    getAllWindows: () => [
      { isDestroyed: () => false, webContents: { send, isDestroyed, isCrashed } },
      {
        isDestroyed: () => false,
        webContents: { send: healthySend, isDestroyed: () => false, isCrashed: () => false }
      }
    ]
  }
}))

vi.mock('electron-updater', () => ({
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: onMock,
    checkForUpdates: checkForUpdatesMock,
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn()
  }
}))

const settings = vi.hoisted(() => ({
  autoUpdate: false,
  autoRestart: false,
  updateCheckIntervalHours: 0
}))
vi.mock('./settings-store', () => ({ getSettings: () => settings }))

vi.mock('./appimage-launchers', () => ({
  retargetAppImageLaunchers: vi.fn().mockReturnValue(0)
}))

describe('checkForUpdates UX', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    send.mockReset()
    isDestroyed.mockReturnValue(false)
    isCrashed.mockReturnValue(false)
    checkForUpdatesMock.mockResolvedValue(undefined)
    markerExists.mockReturnValue(false)
    vi.stubEnv('APPIMAGE', '')
    vi.stubEnv('PORTABLE_EXECUTABLE_DIR', '')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    Object.defineProperty(process, 'resourcesPath', {
      value: 'C:\\Kudu\\resources',
      configurable: true
    })
  })

  it('broadcasts an error on Linux when not running as AppImage (silent no-op was the bug)', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    const { checkForUpdates } = await import('./auto-updater')
    await checkForUpdates()
    expect(checkForUpdatesMock).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(
      'updater:status',
      expect.objectContaining({ state: 'error', error: expect.stringMatching(/AppImage/i) })
    )
  })

  it('runs electron-updater when APPIMAGE is set on Linux', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
    process.env.APPIMAGE = '/home/u/Kudu-x86_64.AppImage'
    const { checkForUpdates } = await import('./auto-updater')
    await checkForUpdates()
    expect(checkForUpdatesMock).toHaveBeenCalled()
  })

  it.each(['exe', 'zip'])(
    'blocks every installer update entry point for portable %s',
    async (format) => {
      if (format === 'exe') vi.stubEnv('PORTABLE_EXECUTABLE_DIR', 'D:\\Kudu')
      else markerExists.mockReturnValue(true)
      const updater = await import('./auto-updater')
      const { autoUpdater } = await import('electron-updater')
      updater.initAutoUpdater({ daemon: true })
      updater.updateCheckInterval(1)
      updater.setAutoDownload(true)
      await updater.checkForUpdates()
      await updater.downloadUpdate()
      updater.installUpdate()
      expect(onMock).not.toHaveBeenCalled()
      expect(checkForUpdatesMock).not.toHaveBeenCalled()
      expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
      expect(autoUpdater.autoDownload).toBe(false)
      expect(send).toHaveBeenCalledWith(
        'updater:status',
        expect.objectContaining({
          state: 'error',
          error: expect.stringMatching(/manual updates/i)
        })
      )
    }
  )

  it('retains installed Windows update checks without a portable marker', async () => {
    const { checkForUpdates } = await import('./auto-updater')
    await checkForUpdates()
    expect(checkForUpdatesMock).toHaveBeenCalled()
  })

  it.each(['destroyed', 'crashed', 'disposed during send'])(
    'keeps updater status and delivers to healthy windows when a renderer is %s',
    async (failure) => {
      if (failure === 'destroyed') isDestroyed.mockReturnValue(true)
      if (failure === 'crashed') isCrashed.mockReturnValue(true)
      if (failure === 'disposed during send') {
        send.mockImplementation(() => {
          throw new Error('Render frame was disposed before WebFrameMain could be accessed')
        })
      }
      const updater = await import('./auto-updater')
      updater.initAutoUpdater()
      const notify = onMock.mock.calls.find(([event]) => event === 'update-not-available')![1]
      expect(() => notify()).not.toThrow()
      expect(updater.getUpdateStatus()).toEqual({ state: 'not-available' })
      expect(healthySend).toHaveBeenCalledWith('updater:status', { state: 'not-available' })
      if (failure !== 'disposed during send') expect(send).not.toHaveBeenCalled()
    }
  )
})

describe('update install while tasks are running (#661)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.useFakeTimers()
    settings.autoRestart = true
    checkForUpdatesMock.mockResolvedValue(undefined)
    markerExists.mockReturnValue(false)
    vi.stubEnv('APPIMAGE', '')
    vi.stubEnv('PORTABLE_EXECUTABLE_DIR', '')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    Object.defineProperty(process, 'resourcesPath', {
      value: 'C:\\Kudu\\resources',
      configurable: true
    })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    settings.autoRestart = false
  })

  async function setup(opts: { daemon?: boolean } = {}) {
    const updater = await import('./auto-updater')
    const activity = await import('./app-activity')
    const { autoUpdater } = await import('electron-updater')
    updater.initAutoUpdater(opts)
    const downloaded = onMock.mock.calls.find(([event]) => event === 'update-downloaded')![1]
    return { updater, activity, quitAndInstall: vi.mocked(autoUpdater.quitAndInstall), downloaded }
  }

  it.each([false, true])(
    'defers the automatic restart until the running task ends (daemon=%s)',
    async (daemon) => {
      const { updater, activity, quitAndInstall, downloaded } = await setup({ daemon })
      const end = activity.beginActivity()
      downloaded({ version: '9.9.9' })
      expect(quitAndInstall).not.toHaveBeenCalled()
      expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloaded', installPending: true })

      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(quitAndInstall).not.toHaveBeenCalled()

      end()
      // Still within the quiet period after the task: results may be under review.
      await vi.advanceTimersByTimeAsync(updater.AUTO_INSTALL_QUIET_MS - 10_000)
      expect(quitAndInstall).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(10_000 + updater.INSTALL_IDLE_POLL_MS)
      expect(quitAndInstall).toHaveBeenCalledTimes(1)
    }
  )

  it('treats main-process mutations (cleaner deletions etc.) as busy', async () => {
    const { quitAndInstall, downloaded } = await setup()
    const { trackMainWork } = await import('./main-work')
    let finish!: () => void
    void trackMainWork(new Promise<void>((resolve) => (finish = resolve)))
    downloaded({ version: '9.9.9' })
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(quitAndInstall).not.toHaveBeenCalled()
    finish()
    await vi.advanceTimersByTimeAsync(60_000)
    // Main work has no quiet-period timestamp, so the restart follows the next poll.
    expect(quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('restarts straight away when nothing is running', async () => {
    const { quitAndInstall, downloaded } = await setup()
    downloaded({ version: '9.9.9' })
    expect(quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('does not restart at all when auto-restart is off', async () => {
    settings.autoRestart = false
    const { quitAndInstall, downloaded } = await setup()
    downloaded({ version: '9.9.9' })
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(quitAndInstall).not.toHaveBeenCalled()
  })

  it('drops a parked automatic restart when auto-restart is turned off meanwhile', async () => {
    const { updater, activity, quitAndInstall, downloaded } = await setup()
    const end = activity.beginActivity()
    downloaded({ version: '9.9.9' })
    expect(updater.getUpdateStatus()).toMatchObject({ installPending: true })
    settings.autoRestart = false
    end()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(quitAndInstall).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloaded', installPending: false })
  })

  it('makes an explicit Restart & Install wait for the task, without the quiet period', async () => {
    settings.autoRestart = false
    const { updater, activity, quitAndInstall } = await setup()
    const end = activity.beginActivity()
    updater.installUpdate()
    expect(quitAndInstall).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ installPending: true })
    end()
    await vi.advanceTimersByTimeAsync(updater.INSTALL_IDLE_POLL_MS)
    expect(quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('lets an explicit request shorten a parked automatic install', async () => {
    const { updater, activity, quitAndInstall, downloaded } = await setup()
    const end = activity.beginActivity()
    downloaded({ version: '9.9.9' })
    updater.installUpdate()
    end()
    await vi.advanceTimersByTimeAsync(updater.INSTALL_IDLE_POLL_MS)
    expect(quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('installs immediately on explicit request when idle', async () => {
    const { updater, quitAndInstall } = await setup()
    updater.installUpdate()
    expect(quitAndInstall).toHaveBeenCalledTimes(1)
  })
})
