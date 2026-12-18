import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getDataDir } from './settings-store'
import { logError, logInfo } from './logger'

// ─── Renderer sandbox fallback (Windows) ────────────────────
// Kudu.exe carries a `requireAdministrator` manifest, so the browser process
// always runs from an elevated token. On some Windows machines (Win10 22H2,
// Win11 25H2/26H2, the built-in Administrator account) Chromium cannot start
// its sandboxed renderer from that token: the renderer exits immediately with
//   Renderer process gone: reason=launch-failed exitCode=18
// and no window ever appears. `--no-sandbox` is the only workaround reporters
// have confirmed (#603, #652, #656; related: #549).
//
// Recovery mirrors the GPU fallback: when the main window's renderer fails to
// launch before it ever loaded, persist a marker and relaunch once with
// --no-sandbox. The marker records the Kudu and Electron versions so an
// upgrade retries the sandboxed renderer first; if that still fails, the same
// one-time recovery runs again. contextIsolation and nodeIntegration are not
// touched, and webPreferences.sandbox stays as configured, so the preload keeps
// its restricted sandboxed-renderer API surface.

const MARKER_FILENAME = '.disable-sandbox'

export type SandboxFallbackReason = 'marker' | 'flag' | 'env'

interface SandboxMarker {
  kudu: string
  electron: string
}

let activeReason: SandboxFallbackReason | null = null
let attemptedRecovery = false

function markerPath(): string {
  return join(getDataDir(), MARKER_FILENAME)
}

function currentVersions(): SandboxMarker {
  return { kudu: app.getVersion(), electron: process.versions.electron ?? '' }
}

/** Whether a persisted marker applies to the running Kudu/Electron build. */
function readMarker(): 'current' | 'stale' | 'absent' {
  let raw: string
  try {
    if (!existsSync(markerPath())) return 'absent'
    raw = readFileSync(markerPath(), 'utf8')
  } catch {
    return 'absent'
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SandboxMarker>
    const now = currentVersions()
    return parsed.kudu === now.kudu && parsed.electron === now.electron ? 'current' : 'stale'
  } catch {
    return 'stale'
  }
}

/**
 * Decide whether the renderer's OS sandbox is disabled for this launch and
 * remember the answer for {@link getSandboxFallbackReason}. A marker written by
 * a different Kudu/Electron build is discarded so the sandbox is retried.
 * Must be called before app.whenReady(), after any userData override.
 */
export function resolveSandboxFallback(): SandboxFallbackReason | null {
  const marker = readMarker()
  if (marker === 'stale') {
    try {
      rmSync(markerPath(), { force: true })
    } catch {
      // Ignored: a stale marker is never honored, so leaving it is harmless.
    }
    logInfo(
      'Renderer sandbox fallback marker is from another Kudu/Electron build; retrying sandbox'
    )
  }
  if (marker === 'current') activeReason = 'marker'
  else if (process.argv.includes('--no-sandbox')) activeReason = 'flag'
  else if (process.env.KUDU_DISABLE_SANDBOX) activeReason = 'env'
  else activeReason = null
  return activeReason
}

/** Why the renderer sandbox is disabled this launch, or null when it is on. */
export function getSandboxFallbackReason(): SandboxFallbackReason | null {
  return activeReason
}

/** Disable Chromium's process sandbox. Must be called before app.whenReady(). */
export function applySandboxFallbackSwitches(reason: SandboxFallbackReason): void {
  app.commandLine.appendSwitch('no-sandbox')
  logInfo(`Renderer sandbox fallback active (${reason}): Chromium sandbox disabled for this launch`)
}

function persistMarker(): void {
  try {
    const dir = getDataDir()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(markerPath(), JSON.stringify(currentVersions()))
  } catch (error) {
    // Best effort: this run still relaunches with --no-sandbox.
    logError('Could not persist renderer sandbox fallback marker:', error)
  }
}

/**
 * Called when the main window's renderer process is gone before it ever
 * finished loading. On Windows, a sandboxed `launch-failed` triggers one
 * relaunch with --no-sandbox. Returns true when a relaunch is under way, so
 * the caller must not show its startup-failure dialog.
 */
export function recoverFromSandboxLaunchFailure(details: {
  reason: string
  exitCode: number
}): boolean {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  if (details.reason !== 'launch-failed') return false
  // Already unsandboxed (or already relaunching): relaunching again would
  // loop, so let the diagnostic dialog explain the failure instead.
  if (attemptedRecovery || activeReason !== null) return false
  attemptedRecovery = true

  logError(
    `Sandboxed renderer failed to launch (exitCode=${details.exitCode}); relaunching with the renderer sandbox disabled`
  )
  persistMarker()
  // Hand the single-instance lock over before the replacement starts (#651).
  app.releaseSingleInstanceLock()
  app.relaunch({ args: process.argv.slice(1).concat('--no-sandbox') })
  app.exit(0)
  return true
}
