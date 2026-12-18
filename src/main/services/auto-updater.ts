import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { IPC } from '../../shared/channels'
import { getSettings } from './settings-store'
import { retargetAppImageLaunchers } from './appimage-launchers'
import { isPortable } from './portable'
import { isAppBusy } from './app-activity'
import type { UpdateStatus } from '../../shared/types'

let status: UpdateStatus = { state: 'idle' }
let daemonMode = false
let checkInterval: ReturnType<typeof setInterval> | null = null
let pendingInstall: {
  timer: ReturnType<typeof setInterval>
  quietMs: number
  /** The user clicked Restart & Install, so the autoRestart setting no longer applies. */
  explicit: boolean
} | null = null

/** How often a deferred install re-checks whether the app has gone idle. */
export const INSTALL_IDLE_POLL_MS = 5_000
/**
 * Automatic restarts also wait this long after the last task ends, so scan results the user
 * is still reviewing (or the next step of a scan → clean flow) aren't thrown away.
 */
export const AUTO_INSTALL_QUIET_MS = 5 * 60_000

function log(message: string): void {
  if (daemonMode) process.stdout.write(`[${new Date().toISOString()}] [updater] ${message}\n`)
  else console.log(`Auto-updater: ${message}`)
}

/**
 * Restart into the downloaded update only once no scan, clean or other task is running
 * (#661): quitting mid-clean killed the work and made the user start over. While busy the
 * install is parked and re-checked on a timer; autoInstallOnAppQuit still applies it if the
 * user quits first. `quietMs` additionally requires that long since the last task ended.
 */
function installWhenIdle(quietMs: number, explicit: boolean): void {
  if (pendingInstall) {
    // An explicit request upgrades a parked automatic one to "as soon as the task ends".
    pendingInstall.quietMs = Math.min(pendingInstall.quietMs, quietMs)
    pendingInstall.explicit ||= explicit
    return
  }
  if (!isAppBusy(quietMs)) {
    autoUpdater.quitAndInstall(true, true)
    return
  }
  log('Update ready; waiting for running tasks to finish before restarting')
  const timer = setInterval(() => {
    if (!pendingInstall) return
    // The user may turn off auto-restart while an automatic install is parked; honor that
    // (the update still installs on quit). Daemon mode always restarts.
    if (!pendingInstall.explicit && !daemonMode && !getSettings().autoRestart) {
      clearInterval(pendingInstall.timer)
      pendingInstall = null
      log('Auto-restart was turned off; the update will install when Kudu quits')
      broadcast({ ...status, installPending: false })
      return
    }
    if (isAppBusy(pendingInstall.quietMs)) return
    clearInterval(pendingInstall.timer)
    pendingInstall = null
    log('Tasks finished; installing update and restarting')
    autoUpdater.quitAndInstall(true, true)
  }, INSTALL_IDLE_POLL_MS)
  pendingInstall = { timer, quietMs, explicit }
  broadcast({ ...status, installPending: true })
}

function broadcast(next: UpdateStatus): void {
  const s: UpdateStatus = pendingInstall ? { ...next, installPending: true } : next
  status = s
  if (daemonMode) {
    const ts = new Date().toISOString()
    const detail = s.version ? ` v${s.version}` : ''
    const progress = s.progress != null ? ` ${s.progress}%` : ''
    const error = s.error ? ` — ${s.error}` : ''
    process.stdout.write(`[${ts}] [updater] ${s.state}${detail}${progress}${error}\n`)
    return
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) continue
    // isDestroyed() returns false while the render frame is mid-teardown,
    // so .send() still throws "Render frame was disposed before WebFrameMain
    // could be accessed". Swallow it — there's no recipient anyway, and the
    // unhandled stack trace was the loudest signal in issue #148, masking
    // the actual renderer crash.
    try {
      win.webContents.send(IPC.UPDATER_STATUS, s)
    } catch {
      /* renderer gone — nothing to deliver to */
    }
  }
}

interface InitOptions {
  daemon?: boolean
}

/** electron-updater only supports AppImage on Linux and NSIS on Windows. */
function shouldSkipUpdater(): boolean {
  if (process.platform === 'linux' && !process.env.APPIMAGE) return true
  if (isPortable()) return true
  return false
}

function skipReason(): string {
  if (!app.isPackaged) return 'Updates are unavailable in development builds'
  if (process.platform === 'linux' && !process.env.APPIMAGE) {
    return 'In-app updates require the AppImage build (deb/package installs use your package manager)'
  }
  if (isPortable()) {
    return 'Portable builds require manual updates. Download the latest portable build from GitHub Releases.'
  }
  return 'Updates are unavailable for this package format'
}

export function initAutoUpdater(opts: InitOptions = {}): void {
  if (!app.isPackaged) return

  if (shouldSkipUpdater()) {
    console.log('Auto-updater: skipping (unsupported package format)')
    return
  }

  daemonMode = opts.daemon === true

  const settings = getSettings()
  autoUpdater.autoDownload = daemonMode || settings.autoUpdate
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => {
    broadcast({ state: 'checking' })
  })

  autoUpdater.on('update-available', (info) => {
    broadcast({ state: 'available', version: info.version })
  })

  autoUpdater.on('update-not-available', () => {
    broadcast({ state: 'not-available' })
  })

  autoUpdater.on('download-progress', (prog) => {
    broadcast({ state: 'downloading', progress: Math.round(prog.percent) })
  })

  autoUpdater.on('update-downloaded', (info) => {
    broadcast({ state: 'downloaded', version: info.version })
    // Daemon always restarts; GUI mode only if the user opted in. Either way, never mid-task.
    if (daemonMode || getSettings().autoRestart) {
      log(`Installing v${info.version} and restarting once idle...`)
      installWhenIdle(AUTO_INSTALL_QUIET_MS, false)
    }
  })

  autoUpdater.on('error', (err) => {
    broadcast({ state: 'error', error: err?.message || 'Update failed' })
  })

  // Versioned → stable AppImage rename leaves .desktop Exec= on the deleted path (#401).
  // Must stay sync: this fires inside quitAndInstall before the process exits.
  autoUpdater.on('appimage-filename-updated', (newFile: string) => {
    const oldFile = process.env.APPIMAGE
    if (typeof newFile !== 'string' || !oldFile || oldFile === newFile) return
    try {
      retargetAppImageLaunchers(oldFile, newFile)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('Auto-updater: failed to retarget desktop launchers:', message)
    }
  })

  // Check on startup
  autoUpdater.checkForUpdates().catch((err) => {
    console.error('Auto-updater check failed:', err?.message || err)
  })

  // Periodic background checks
  startPeriodicChecks(settings.updateCheckIntervalHours)
}

function startPeriodicChecks(intervalHours: number): void {
  if (checkInterval) clearInterval(checkInterval)
  if (intervalHours <= 0) return
  const ms = intervalHours * 60 * 60 * 1000
  checkInterval = setInterval(() => {
    const settings = getSettings()
    autoUpdater.autoDownload = daemonMode || settings.autoUpdate
    autoUpdater.checkForUpdates().catch((err) => {
      console.error('Auto-updater periodic check failed:', err?.message || err)
    })
  }, ms)
}

/** Call when the user changes updateCheckIntervalHours at runtime */
export function updateCheckInterval(hours: number): void {
  if (!app.isPackaged || shouldSkipUpdater()) return
  startPeriodicChecks(hours)
}

export function checkForUpdates(): Promise<void> {
  // About → Check for updates used to resolve with no status change when the
  // package format is unsupported (common on Linux .deb), so the button looked dead.
  if (!app.isPackaged || shouldSkipUpdater()) {
    broadcast({ state: 'error', error: skipReason() })
    return Promise.resolve()
  }
  return autoUpdater
    .checkForUpdates()
    .then(() => {})
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      broadcast({ state: 'error', error: message || 'Update check failed' })
    })
}

export function downloadUpdate(): Promise<void> {
  if (!app.isPackaged || shouldSkipUpdater()) {
    broadcast({ state: 'error', error: skipReason() })
    return Promise.resolve()
  }
  return autoUpdater
    .downloadUpdate()
    .then(() => {})
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      broadcast({ state: 'error', error: message || 'Update download failed' })
    })
}

export function installUpdate(): void {
  if (!app.isPackaged || shouldSkipUpdater()) return
  // The user asked for it, so skip the quiet period, but still let a running task finish.
  installWhenIdle(0, true)
}

export function getUpdateStatus(): UpdateStatus {
  return status
}

export function setAutoDownload(enabled: boolean): void {
  if (!app.isPackaged || shouldSkipUpdater()) return
  autoUpdater.autoDownload = enabled
}
