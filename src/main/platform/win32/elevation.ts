import { execFileSync } from 'child_process'
import { win32 as path } from 'path'
import { logError, logInfo } from '../../services/logger'
import type { PlatformElevation } from '../types'

let _isAdmin: boolean | null = null

/** RID of the High Mandatory Level label (S-1-16-12288) an elevated token carries. */
const HIGH_MANDATORY_LEVEL = 12288
const WHOAMI_TIMEOUT_MS = 10_000
// PowerShell cold starts can take several seconds on slow disks or under AV
// scanning, so give the fallback more headroom than the old 5s limit.
const POWERSHELL_TIMEOUT_MS = 20_000

// Check the security token inherited from Kudu rather than probing a Windows
// service. `net session` also requires the Server (LanmanServer) service, so it
// reports access denied on elevated systems where that service is disabled.
// The script prints an explicit marker so a script failure (for example
// constrained language mode blocking the .NET calls) is never read as "not admin".
const ADMIN_TOKEN_CHECK = [
  '$identity = [Security.Principal.WindowsIdentity]::GetCurrent()',
  '$principal = [Security.Principal.WindowsPrincipal]::new($identity)',
  "'KUDU_ELEVATED=' + $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"
].join('; ')

function system32(): string {
  return path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32')
}

/** Extracts the mandatory integrity level RID (S-1-16-<rid>) from `whoami /groups` output. */
export function parseMandatoryLevel(output: string): number | null {
  const match = /\bS-1-16-(\d+)\b/i.exec(output)
  return match ? Number(match[1]) : null
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Reads the process token's integrity level with the native whoami.exe. SIDs
 * are not localized, so this works on every display language and does not
 * depend on PowerShell being available or unrestricted.
 */
function checkWithWhoami(): boolean | null {
  try {
    const output = execFileSync(
      path.join(system32(), 'whoami.exe'),
      ['/groups', '/fo', 'csv', '/nh'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: WHOAMI_TIMEOUT_MS,
        windowsHide: true
      }
    )
    const level = parseMandatoryLevel(output)
    if (level === null) {
      logError('Elevation check: whoami output had no mandatory label')
      return null
    }
    return level >= HIGH_MANDATORY_LEVEL
  } catch (error) {
    logError(`Elevation check: whoami failed: ${errorText(error)}`)
    return null
  }
}

function checkWithPowerShell(): boolean | null {
  try {
    const output = execFileSync(
      path.join(system32(), 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', ADMIN_TOKEN_CHECK],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: POWERSHELL_TIMEOUT_MS,
        windowsHide: true
      }
    )
    const match = /KUDU_ELEVATED=(True|False)/i.exec(output)
    if (!match) {
      logError('Elevation check: PowerShell returned no result')
      return null
    }
    return match[1].toLowerCase() === 'true'
  } catch (error) {
    logError(`Elevation check: PowerShell failed: ${errorText(error)}`)
    return null
  }
}

export function createWin32Elevation(): PlatformElevation {
  return {
    isAdmin(): boolean {
      if (_isAdmin !== null) return _isAdmin

      const checks: Array<[string, () => boolean | null]> = [
        ['whoami', checkWithWhoami],
        ['PowerShell', checkWithPowerShell]
      ]
      for (const [method, check] of checks) {
        const result = check()
        if (result === null) continue
        logInfo(`Elevation check: ${result ? 'elevated' : 'not elevated'} (via ${method})`)
        _isAdmin = result
        return result
      }

      // Neither method could read the token. Report not elevated (admin-only
      // features stay disabled) and cache it so callers are not blocked again.
      logError('Elevation check: could not determine elevation; assuming not elevated')
      _isAdmin = false
      return false
    }
  }
}
