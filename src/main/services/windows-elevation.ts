import { app } from 'electron'
import { execFile } from 'child_process'
import { psUtf8 } from './exec-utf8'
import { logError } from './logger'

let relaunchPending = false

/** Release the instance lock before Windows starts the elevated replacement. */
export function relaunchWindowsAsAdmin(exePath: string): void {
  if (relaunchPending) return
  relaunchPending = true
  const packaged = app.isPackaged
  if (packaged) app.releaseSingleInstanceLock()

  const failed = (error: Error): void => {
    relaunchPending = false
    logError('Windows elevation relaunch failed:', error)
    // A cancelled UAC prompt must leave this instance usable. If another copy
    // acquired the lock while the prompt was open, defer to that copy instead.
    if (packaged && !app.requestSingleInstanceLock()) app.quit()
  }

  try {
    const script = `$ErrorActionPreference = 'Stop'; Start-Process -FilePath '${exePath.replace(/'/g, "''")}' -Verb RunAs`
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psUtf8(script)],
      { windowsHide: true },
      (error) => {
        if (error) failed(error)
        else app.exit(0)
      }
    )
  } catch (error) {
    failed(error instanceof Error ? error : new Error(String(error)))
  }
}
