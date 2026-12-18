import { app, ipcMain, shell } from 'electron'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'fs'
import { join, basename, extname, resolve, normalize } from 'path'
import { createHash } from 'crypto'
import { IPC } from '../../shared/channels'
import type { StartupItem, StartupBootTrace, StartupBootEntry } from '../../shared/types'
import { getPlatform } from '../platform'
import { psUtf8, execNativeUtf8 } from '../services/exec-utf8'

const execFileAsync = promisify(execFile)

function psArgs(script: string): string[] {
  return ['-NoProfile', '-NonInteractive', '-Command', psUtf8(script)]
}

interface DisabledEntry {
  name: string
  command: string
  location: string
  source: StartupItem['source']
  /** Epoch ms when the program was first seen to be gone from disk. */
  missingSince?: number
}

/**
 * How long a disabled program must stay missing before we forget it. A single
 * scan is not enough evidence: an updater that replaces its executable makes
 * the program briefly disappear, and these records are the only copy of the
 * command we have.
 */
const MISSING_GRACE_MS = 24 * 60 * 60 * 1000

function getDisabledFilePath(): string {
  const dir = app.isPackaged ? app.getPath('userData') : join(app.getPath('userData'), 'Kudu-Dev')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, 'disabled-startups.json')
}

function readDisabledEntries(): DisabledEntry[] {
  try {
    const filePath = getDisabledFilePath()
    if (existsSync(filePath)) {
      return JSON.parse(readFileSync(filePath, 'utf-8'))
    }
  } catch {
    /* corrupt file, return empty */
  }
  return []
}

function writeDisabledEntries(entries: DisabledEntry[]): void {
  writeFileSync(getDisabledFilePath(), JSON.stringify(entries, null, 2), 'utf-8')
}

// Mutex to serialize disabled-startups.json read/mutate/write operations
let disabledFileLock: Promise<void> = Promise.resolve()
function withDisabledFileLock<T>(fn: () => T): Promise<T> {
  const prev = disabledFileLock
  let resolve: () => void
  disabledFileLock = new Promise<void>((r) => {
    resolve = r
  })
  return prev.then(fn).finally(() => resolve!())
}

function makeStableId(name: string, source: string): string {
  return createHash('sha256').update(`${name}::${source}`).digest('hex').slice(0, 16)
}

// Extract a user-friendly display name from the raw registry value name and command
function deriveDisplayName(registryName: string, command: string): string {
  // Extract exe path — handle both quoted and unquoted paths (including those with spaces ending in .exe)
  const quotedMatch = command.match(/^"([^"]+)"/)
  const exePathMatch = quotedMatch
    ? quotedMatch[1]
    : command.match(/^(.+?\.exe)\b/i)?.[1] || command.match(/^(\S+)/)?.[1] || ''
  const exePath = exePathMatch.replace(/\\/g, '/')
  const exeName = basename(exePath, extname(exePath))

  // electron.app.X pattern -> "X"
  const electronMatch = registryName.match(/^electron\.app\.(.+)$/i)
  if (electronMatch) return electronMatch[1]

  // Names with long hex suffixes (auto-generated) -> derive from prefix or exe
  const hexSuffixMatch = registryName.match(/^(.+?)[_-][A-F0-9]{8,}$/i)
  if (hexSuffixMatch) {
    const prefix = hexSuffixMatch[1].replace(/[-_]/g, ' ')
    if (prefix.length > 20 && exeName) return friendlyExeName(exeName)
    return prefix
  }

  // If the registry name already looks readable, use it.
  // Allow Unicode letters (\p{L}) so accented names like "Système" or "Données" are kept.
  if (
    registryName.includes(' ') ||
    (registryName.length <= 30 && /^[\p{L}\p{N} ._-]+$/u.test(registryName))
  ) {
    return registryName
  }

  // Fallback to exe name
  if (exeName) return friendlyExeName(exeName)

  return registryName
}

function friendlyExeName(name: string): string {
  const knownExes: Record<string, string> = {
    msedge: 'Microsoft Edge',
    chrome: 'Google Chrome',
    firefox: 'Mozilla Firefox',
    steam: 'Steam',
    discord: 'Discord',
    spotify: 'Spotify',
    teams: 'Microsoft Teams',
    'ms-teams': 'Microsoft Teams',
    slack: 'Slack',
    notion: 'Notion',
    onedrive: 'OneDrive',
    googledrivefs: 'Google Drive',
    protondrive: 'Proton Drive',
    lghub_system_tray: 'Logitech G HUB',
    'docker desktop': 'Docker Desktop'
  }

  const lc = name.toLowerCase()
  if (knownExes[lc]) return knownExes[lc]

  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ── Stale target detection ──
// A startup entry whose program has been uninstalled can no longer launch
// anything. We surface those so the user can clear them, and we never let
// them linger in our own bookkeeping (see listStartupItems).

/**
 * Resolve the program a startup command launches.
 *
 * Returns `null` when the target cannot be determined with confidence —
 * relative commands (`rundll32.exe …`), unresolved environment variables,
 * and UNC paths (which can block for seconds when the host is offline).
 * Callers must treat `null` as "unknown, assume present".
 */
function resolveCommandTarget(command: string): string | null {
  if (!command) return null
  const trimmed = command.trim()
  const quoted = trimmed.match(/^"([^"]+)"/)
  let target = quoted
    ? quoted[1]
    : trimmed.match(/^(.+?\.(?:exe|com|bat|cmd|scr|lnk))(?:\s|$)/i)?.[1] ||
      trimmed.match(/^(\S+)/)?.[1] ||
      ''
  if (!target) return null

  // Expand %VAR% references; bail out when any of them is unknown to us
  let unresolved = false
  target = target.replace(/%([^%]+)%/g, (match, name: string) => {
    const value = process.env[name] ?? process.env[name.toUpperCase()]
    if (!value) {
      unresolved = true
      return match
    }
    return value
  })
  if (unresolved) return null

  // Only drive-letter absolute paths can be checked cheaply and reliably
  if (!/^[a-z]:[\\/]/i.test(target)) return null
  return target
}

/** Entries living under the Windows directory are never treated as stale. */
function isSystemPath(target: string): boolean {
  const winDir = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  return target.toLowerCase().startsWith(winDir.toLowerCase().replace(/[\\/]+$/, '') + '\\')
}

/** True only when the command's target is *known* to be gone from disk. */
function isTargetMissing(command: string): boolean {
  const target = resolveCommandTarget(command)
  if (!target || isSystemPath(target)) return false
  try {
    // Trust a negative result only when the volume itself is mounted, so an
    // unplugged drive is not mistaken for an uninstalled program.
    if (!existsSync(target.slice(0, 3))) return false
    return !existsSync(target)
  } catch {
    return false
  }
}

/**
 * Resolve a Startup-folder shortcut to the program it launches so shortcuts
 * left behind by uninstalled apps can be flagged. Falls back to the shortcut
 * path itself when the link cannot be read.
 */
function resolveShortcutTarget(filePath: string): string {
  if (extname(filePath).toLowerCase() !== '.lnk') return filePath
  try {
    return shell.readShortcutLink(filePath)?.target || filePath
  } catch {
    return filePath
  }
}

function parseRegOutput(
  stdout: string,
  location: string,
  source: StartupItem['source']
): StartupItem[] {
  const items: StartupItem[] = []
  const lines = stdout.split('\n')
  for (const line of lines) {
    const match = line.match(/^\s+(.+?)\s{4,}REG_SZ\s{4,}(.+)/i)
    if (match) {
      const name = match[1].trim()
      const command = match[2].trim()
      items.push({
        id: makeStableId(name, source),
        name,
        displayName: deriveDisplayName(name, command),
        command,
        location,
        source,
        enabled: true,
        publisher: extractPublisher(command),
        impact: estimateImpact(name, command),
        stale: isTargetMissing(command)
      })
    }
  }
  return items
}

function getStartupFolderItems(): StartupItem[] {
  const items: StartupItem[] = []
  const startupDir = join(
    app.getPath('appData'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup'
  )

  try {
    if (!existsSync(startupDir)) return items
    const files = readdirSync(startupDir)
    for (const file of files) {
      if (file === 'desktop.ini') continue
      const filePath = join(startupDir, file)
      const name = basename(file, extname(file))
      items.push({
        id: makeStableId(name, 'startup-folder'),
        name: file,
        displayName: name,
        command: filePath,
        location: startupDir,
        source: 'startup-folder',
        enabled: true,
        publisher: extractPublisher(filePath),
        impact: estimateImpact(name, filePath),
        stale: isTargetMissing(resolveShortcutTarget(filePath))
      })
    }
  } catch {
    /* skip */
  }

  return items
}

/**
 * Parse the StartupApproved\Run registry keys to detect items that were
 * disabled via Task Manager. These items have a REG_BINARY value where the
 * first byte indicates status: 02 = enabled, 03 = disabled by user,
 * 06 = disabled by OS/policy.
 *
 * Returns which value names each key holds, so callers can tell "no marker"
 * apart from "could not read the key".
 */
async function mergeStartupApproved(items: StartupItem[]): Promise<ApprovedMarkers> {
  const approvedKeys = [
    {
      key: 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
      source: 'registry-hkcu' as const
    },
    {
      key: 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder',
      source: 'startup-folder' as const
    },
    {
      key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
      source: 'registry-hklm' as const
    }
  ]

  const markers: ApprovedMarkers = new Map()

  for (const { key, source } of approvedKeys) {
    const state: ApprovedKeyState = { read: false, names: new Set<string>() }
    markers.set(source, state)
    try {
      const { stdout } = await execNativeUtf8('reg', ['query', key], { timeout: 10000 })
      state.read = true
      const lines = stdout.split('\n')
      for (const line of lines) {
        const match = line.match(/^\s+(.+?)\s{4,}REG_BINARY\s{4,}(\S+)/i)
        if (!match) continue
        const name = match[1].trim()
        const hexData = match[2].trim()
        state.names.add(name)
        // First byte: 02=enabled, 03=disabled by user, 06=disabled by policy
        const firstByte = parseInt(hexData.substring(0, 2), 16)
        const isDisabledByUser = firstByte === 0x03 || firstByte === 0x06

        if (isDisabledByUser) {
          const existing = items.find((i) => i.name === name)
          if (existing) {
            existing.enabled = false
          }
          // Items disabled via Task Manager are removed from the Run key
          // but stay in StartupApproved — we don't add them as standalone
          // entries here since we can't recover their command path reliably
        }
      }
    } catch {
      /* key may not exist */
    }
  }

  return markers
}

/**
 * Query Task Scheduler for logon-triggered tasks that represent user-facing
 * startup apps (e.g. Spotify, Zoom). Filters out OS/system tasks.
 */
async function getScheduledLogonTasks(): Promise<StartupItem[]> {
  const items: StartupItem[] = []

  try {
    const script = `
      Get-ScheduledTask | ForEach-Object {
        $task = $_
        $hasLogon = $false
        foreach ($t in $task.Triggers) {
          if ($t.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger') {
            $hasLogon = $true; break
          }
        }
        if ($hasLogon -and $task.TaskName -ne 'KuduStartup' -and $task.TaskPath -notmatch '^\\\\Microsoft\\\\' -and $task.TaskPath -notmatch '^\\\\ASUS\\\\') {
          $action = ($task.Actions | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskExecAction' } | Select-Object -First 1)
          if ($action) {
            $exe = $action.Execute
            $args = $action.Arguments
            $cmd = if ($args) { "$exe $args" } else { $exe }
            Write-Output "TASK|$($task.TaskName)|$cmd|$($task.State)"
          }
        }
      }
    `

    const { stdout } = await execFileAsync('powershell', psArgs(script), {
      timeout: 15000,
      windowsHide: true
    })

    const lines = stdout
      .trim()
      .split('\n')
      .map((l: string) => l.trim())
      .filter(Boolean)
    for (const line of lines) {
      const parts = line.split('|')
      if (parts[0] !== 'TASK' || parts.length < 4) continue
      const name = parts[1]
      const command = parts[2]
      const state = parts[3]

      items.push({
        id: makeStableId(name, 'task-scheduler'),
        name,
        displayName: deriveDisplayName(name, command),
        command,
        location: 'Task Scheduler',
        source: 'task-scheduler',
        enabled: state === 'Ready' || state === 'Running',
        publisher: extractPublisher(command),
        impact: estimateImpact(name, command),
        stale: isTargetMissing(command)
      })
    }
  } catch {
    /* task scheduler unavailable */
  }

  return items
}

/** Validate that a task name contains only safe characters (letters incl. accented, digits, spaces, dashes, dots, underscores) */
function isSafeTaskName(name: string): boolean {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 260 &&
    /^[\p{L}\p{N} \-._()]+$/u.test(name)
  )
}

// Whitelist of allowed registry locations for startup items
const ALLOWED_STARTUP_LOCATIONS = new Set([
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'
])

/** Value names found under one StartupApproved key. */
interface ApprovedKeyState {
  /** false when the key could not be read — presence is then unknown */
  read: boolean
  names: Set<string>
}

type ApprovedMarkers = Map<StartupItem['source'], ApprovedKeyState>

/** The StartupApproved key Windows consults for a given item source. */
function approvedKeyFor(source: StartupItem['source']): string {
  return source === 'registry-hkcu'
    ? 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
    : 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
}

/**
 * Drop the "disabled by user" marker written to StartupApproved when the item
 * was disabled, so nothing is left behind once we forget an entry.
 *
 * Returns false unless the marker is known to be gone: the caller must then
 * keep its record, otherwise reinstalling the program would leave it silently
 * blocked by the stale marker with no stored command to re-enable it from.
 * A key we failed to read is not evidence of absence — the next scan retries.
 */
async function clearStartupApprovedMarker(
  name: string,
  source: StartupItem['source'],
  markers: ApprovedMarkers
): Promise<boolean> {
  if (source !== 'registry-hkcu' && source !== 'registry-hklm') return true

  const state = markers.get(source)
  if (!state?.read) return false
  if (!state.names.has(name)) return true

  try {
    await execNativeUtf8('reg', ['delete', approvedKeyFor(source), '/v', name, '/f'], {
      timeout: 5000
    })
    return true
  } catch {
    return false // e.g. HKLM without elevation
  }
}

// ── Exported core logic ──

export async function listStartupItems(): Promise<StartupItem[]> {
  // On non-Windows, delegate to platform abstraction
  if (process.platform !== 'win32') {
    return getPlatform().startup.listItems()
  }

  const items: StartupItem[] = []

  // Read HKCU Run
  try {
    const { stdout } = await execNativeUtf8(
      'reg',
      ['query', 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run'],
      { timeout: 10000 }
    )
    items.push(
      ...parseRegOutput(
        stdout,
        'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run',
        'registry-hkcu'
      )
    )
  } catch {
    // Skip
  }

  // Read HKLM Run
  try {
    const { stdout } = await execNativeUtf8(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run'],
      { timeout: 10000 }
    )
    items.push(
      ...parseRegOutput(
        stdout,
        'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run',
        'registry-hklm'
      )
    )
  } catch {
    // Skip
  }

  // Read HKLM Wow6432Node Run (32-bit apps on 64-bit Windows)
  try {
    const { stdout } = await execNativeUtf8(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'],
      { timeout: 10000 }
    )
    items.push(
      ...parseRegOutput(
        stdout,
        'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run',
        'registry-hklm'
      )
    )
  } catch {
    // Skip
  }

  // Read Startup folder
  items.push(...getStartupFolderItems())

  // Check StartupApproved\Run — items disabled via Task Manager are removed
  // from Run but kept here with a 03 byte prefix. Merge their enabled state
  // and add any missing items that exist only in the approved list.
  const approvedMarkers = await mergeStartupApproved(items)

  // Read Task Scheduler logon-trigger tasks (user-facing apps like Spotify)
  const scheduledItems = await getScheduledLogonTasks()
  for (const sItem of scheduledItems) {
    if (!items.some((i) => i.name === sItem.name)) {
      items.push(sItem)
    }
  }

  // Merge disabled state: mark items found in disabled file, add missing ones.
  //
  // Disabling an item removes it from the Run key, so this file is the only
  // record we have of it. If the program is uninstalled afterwards, nothing
  // on the system references it any more and the entry would haunt the list
  // forever — surviving registry cleaning and even a Kudu reinstall, since
  // the file lives in userData.
  //
  // Such an entry is flagged as stale straight away so the user can clear it
  // in one click, and is forgotten automatically once its program has stayed
  // missing for MISSING_GRACE_MS and Windows' own disable marker is gone too.
  const now = Date.now()
  const disabled = await withDisabledFileLock(async () => {
    const entries = readDisabledEntries()
    const kept: DisabledEntry[] = []
    let changed = false

    for (const entry of entries) {
      const backed = items.some((i) => i.name === entry.name && i.source === entry.source)
      if (backed || !isTargetMissing(entry.command)) {
        // Present again — restart the clock
        if (entry.missingSince !== undefined) changed = true
        kept.push({
          name: entry.name,
          command: entry.command,
          location: entry.location,
          source: entry.source
        })
        continue
      }

      const missingSince = entry.missingSince ?? now
      if (missingSince !== entry.missingSince) changed = true

      const expired = now - missingSince >= MISSING_GRACE_MS
      if (
        expired &&
        (await clearStartupApprovedMarker(entry.name, entry.source, approvedMarkers))
      ) {
        changed = true
        continue
      }
      kept.push({ ...entry, missingSince })
    }

    if (changed) writeDisabledEntries(kept)
    return kept
  })

  for (const entry of disabled) {
    const existing = items.find((i) => i.name === entry.name && i.source === entry.source)
    if (existing) {
      existing.enabled = false
    } else {
      items.push({
        id: makeStableId(entry.name, entry.source),
        name: entry.name,
        displayName: deriveDisplayName(entry.name, entry.command),
        command: entry.command,
        location: entry.location,
        source: entry.source,
        enabled: false,
        publisher: extractPublisher(entry.command),
        impact: estimateImpact(entry.name, entry.command),
        stale: entry.missingSince !== undefined
      })
    }
  }

  return items
}

/**
 * Read a REG_SZ value from a Run key. Returns null when the value doesn't exist
 * (or isn't a plain string), so callers can fail closed.
 */
async function readRunValue(location: string, name: string): Promise<string | null> {
  try {
    const { stdout } = await execNativeUtf8('reg', ['query', location, '/v', name], {
      timeout: 10000
    })
    const prefix = `${name}    REG_SZ    `
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.replace(/^\s+/, '')
      if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length).trim()
    }
    return null
  } catch {
    return null
  }
}

export async function toggleStartupItem(
  name: string,
  location: string,
  command: string,
  source: StartupItem['source'],
  enabled: boolean
): Promise<boolean> {
  // On non-Windows, delegate to platform abstraction
  if (process.platform !== 'win32') {
    return getPlatform().startup.toggleItem(name, location, command, source, enabled)
  }

  if (source === 'task-scheduler') {
    if (!isSafeTaskName(name)) return false
    // Enable/disable scheduled tasks via PowerShell
    try {
      const action = enabled ? 'Enable-ScheduledTask' : 'Disable-ScheduledTask'
      await execFileAsync(
        'powershell',
        psArgs(`${action} -TaskName '${name.replace(/'/g, "''")}' -ErrorAction Stop`),
        { timeout: 10000, windowsHide: true }
      )
    } catch {
      return false
    }
    return true
  }

  // Validate registry location against whitelist
  if (!ALLOWED_STARTUP_LOCATIONS.has(location)) return false

  // Determine the matching StartupApproved key so Windows itself
  // honours the enable/disable state (same mechanism Task Manager uses).
  const approvedKey = approvedKeyFor(source)

  if (!enabled) {
    // Never trust the caller-supplied command: it is persisted to the disabled
    // entries file and later written back into the Run key on re-enable. Read
    // the authoritative value from the registry and fail closed if it is absent,
    // so a compromised renderer or cloud channel can't plant arbitrary autoruns.
    const registryCommand = await readRunValue(location, name)
    if (registryCommand === null) return false

    // Write a "disabled by user" marker (first byte 03) to StartupApproved.
    // This is the authoritative signal Windows checks — even if the Run value
    // is re-created by the app, Windows will skip it while the marker is 03.
    // The value is a 12-byte REG_BINARY: status byte + 8-byte timestamp + padding.
    let approvedOk = false
    let deleteOk = false
    try {
      await execNativeUtf8(
        'reg',
        [
          'add',
          approvedKey,
          '/v',
          name,
          '/t',
          'REG_BINARY',
          '/d',
          '030000000000000000000000',
          '/f'
        ],
        { timeout: 10000 }
      )
      approvedOk = true
    } catch {
      // May fail if key doesn't exist yet — fall through to Run deletion
    }

    try {
      await execNativeUtf8('reg', ['delete', location, '/v', name, '/f'], { timeout: 10000 })
      deleteOk = true
    } catch {
      // Registry op may fail for permissions
    }

    // If neither registry operation succeeded, the disable didn't take effect
    if (!approvedOk && !deleteOk) return false

    await withDisabledFileLock(() => {
      const disabled = readDisabledEntries()
      if (!disabled.some((e) => e.name === name && e.source === source)) {
        disabled.push({ name, command: registryCommand, location, source })
      }
      writeDisabledEntries(disabled)
    })
  } else {
    // When re-enabling, ONLY use the stored command from the disabled entries file
    // to prevent a compromised renderer from writing arbitrary autorun commands
    const disabled = readDisabledEntries()
    const stored = disabled.find((e) => e.name === name && e.source === source)
    // Reject if no stored entry exists — we cannot trust renderer-supplied commands
    if (!stored) return false
    const safeCommand = stored.command

    let addOk = false
    try {
      await execNativeUtf8(
        'reg',
        ['add', location, '/v', name, '/t', 'REG_SZ', '/d', safeCommand, '/f'],
        { timeout: 10000 }
      )
      addOk = true
    } catch {
      // Registry op may fail for permissions
    }

    // Write an "enabled" marker (first byte 02) to StartupApproved
    try {
      await execNativeUtf8(
        'reg',
        [
          'add',
          approvedKey,
          '/v',
          name,
          '/t',
          'REG_BINARY',
          '/d',
          '020000000000000000000000',
          '/f'
        ],
        { timeout: 10000 }
      )
    } catch {
      // Non-critical — Run key entry is sufficient for most apps
    }

    // If the critical Run key write failed, the enable didn't take effect
    if (!addOk) return false

    await withDisabledFileLock(() => {
      const current = readDisabledEntries()
      writeDisabledEntries(current.filter((e) => !(e.name === name && e.source === source)))
    })
  }
  return true
}

export async function deleteStartupItem(
  name: string,
  location: string,
  source: StartupItem['source']
): Promise<boolean> {
  // On non-Windows, delegate to platform abstraction
  if (process.platform !== 'win32') {
    return getPlatform().startup.deleteItem?.(name, location, source) ?? false
  }

  let deletedSource = false

  try {
    if (source === 'task-scheduler') {
      if (!isSafeTaskName(name)) return false
      // Unregister only if the task is still there — a task that has
      // already been removed elsewhere must not fail the delete, or the
      // item stays listed with no way to clear it.
      const taskName = name.replace(/'/g, "''")
      await execFileAsync(
        'powershell',
        psArgs(
          `$task = Get-ScheduledTask -TaskName '${taskName}' -ErrorAction SilentlyContinue; ` +
            `if ($task) { Unregister-ScheduledTask -TaskName '${taskName}' -Confirm:$false -ErrorAction Stop }`
        ),
        { timeout: 10000, windowsHide: true }
      )
      deletedSource = true
    } else if (source === 'startup-folder') {
      // Validate that the path is actually within the Startup folder to prevent arbitrary file deletion
      const startupDir = join(
        app.getPath('appData'),
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        'Startup'
      )
      const resolvedLocation = resolve(location)
      const resolvedStartupDir = resolve(startupDir)
      if (!resolvedLocation.toLowerCase().startsWith(resolvedStartupDir.toLowerCase() + '\\')) {
        return false
      }
      try {
        unlinkSync(resolvedLocation)
        deletedSource = true
      } catch (err: any) {
        // File already gone — treat as success
        if (err.code === 'ENOENT') deletedSource = true
      }
    } else {
      // Registry-based items: validate location against whitelist
      if (!ALLOWED_STARTUP_LOCATIONS.has(location)) return false
      // Delete from Run key and StartupApproved
      try {
        await execNativeUtf8('reg', ['delete', location, '/v', name, '/f'], { timeout: 10000 })
        deletedSource = true
      } catch {
        // Entry may already be deleted (e.g. disabled via toggle) — that's fine
        deletedSource = true
      }
      // Also clean up StartupApproved entry if it exists
      const approvedKey = approvedKeyFor(source)
      try {
        await execNativeUtf8('reg', ['delete', approvedKey, '/v', name, '/f'], { timeout: 5000 })
      } catch {
        /* may not exist */
      }
    }
  } catch {
    // Task scheduler unregister failed — real error
    return false
  }

  // Always clean up disabled entries file
  try {
    await withDisabledFileLock(() => {
      const disabled = readDisabledEntries()
      writeDisabledEntries(disabled.filter((e) => !(e.name === name && e.source === source)))
    })
  } catch {
    /* ignore */
  }

  return deletedSource
}

export function registerStartupManagerIpc(): void {
  ipcMain.handle(IPC.STARTUP_LIST, () => listStartupItems())

  ipcMain.handle(IPC.STARTUP_BOOT_TRACE, () => getBootTrace())

  ipcMain.handle(
    IPC.STARTUP_TOGGLE,
    async (
      _event,
      name: string,
      location: string,
      command: string,
      source: StartupItem['source'],
      enabled: boolean
    ) => {
      return toggleStartupItem(name, location, command, source, enabled)
    }
  )

  ipcMain.handle(
    IPC.STARTUP_DELETE,
    async (_event, name: string, location: string, source: StartupItem['source']) => {
      return deleteStartupItem(name, location, source)
    }
  )
}

function extractPublisher(command: string | undefined): string {
  if (!command) return 'Unknown'
  const lc = command.toLowerCase()
  if (lc.includes('google')) return 'Google LLC'
  if (
    lc.includes('\\microsoft\\') ||
    lc.includes('microsoft edge') ||
    lc.includes('\\msteams') ||
    lc.includes('onedrive')
  )
    return 'Microsoft Corporation'
  if (lc.includes('discord')) return 'Discord Inc.'
  if (lc.includes('spotify')) return 'Spotify AB'
  if (lc.includes('steam')) return 'Valve Corporation'
  if (lc.includes('nvidia')) return 'NVIDIA Corporation'
  if (lc.includes('amd') || lc.includes('radeon')) return 'AMD'
  if (lc.includes('intel')) return 'Intel Corporation'
  if (lc.includes('mozilla') || lc.includes('firefox')) return 'Mozilla Foundation'
  if (lc.includes('notion')) return 'Notion Labs'
  if (lc.includes('slack')) return 'Salesforce'
  if (lc.includes('zoom')) return 'Zoom Video Communications'
  if (lc.includes('adobe')) return 'Adobe Inc.'
  if (lc.includes('logitech') || lc.includes('lghub')) return 'Logitech'
  if (lc.includes('corsair') || lc.includes('icue')) return 'Corsair'
  if (lc.includes('razer')) return 'Razer Inc.'
  if (lc.includes('docker')) return 'Docker Inc.'
  if (lc.includes('proton')) return 'Proton AG'
  if (lc.includes('dropbox')) return 'Dropbox Inc.'
  if (lc.includes('1password')) return 'AgileBits Inc.'
  if (lc.includes('realtek')) return 'Realtek'
  if (lc.includes('hp') || lc.includes('hewlett')) return 'HP Inc.'
  if (lc.includes('dell')) return 'Dell Technologies'
  if (lc.includes('lenovo')) return 'Lenovo'
  if (lc.includes('asus')) return 'ASUS'
  if (lc.includes('clair')) return 'Clair'
  return 'Unknown'
}

export async function getBootTrace(): Promise<StartupBootTrace> {
  const empty: StartupBootTrace = {
    totalBootMs: 0,
    lastBootDate: null,
    mainPathMs: 0,
    startupAppsMs: 0,
    entries: [],
    available: false,
    needsAdmin: false
  }

  // On non-Windows, delegate to platform abstraction (or return unavailable)
  if (process.platform !== 'win32') {
    const platformTrace = await getPlatform().startup.getBootTrace?.()
    return platformTrace ?? empty
  }

  try {
    // Query the Diagnostics-Performance event log for boot trace data.
    // This log requires admin or Event Log Readers group membership.
    // The script outputs STATUS|DENIED if access is denied so the UI can
    // show a helpful message instead of "unavailable".
    const bootScript = `
      $log = 'Microsoft-Windows-Diagnostics-Performance/Operational'
      try {
        $boot = Get-WinEvent -LogName $log -FilterXPath '*[System[EventID=100]]' -MaxEvents 1 -ErrorAction Stop
        $xml = [xml]$boot.ToXml()
        $ns = New-Object Xml.XmlNamespaceManager($xml.NameTable)
        $ns.AddNamespace('e','http://schemas.microsoft.com/win/2004/08/events/event')
        $totalMs = $xml.SelectSingleNode('//e:EventData/e:Data[@Name="BootTime"]', $ns).'#text'
        $mainMs = $xml.SelectSingleNode('//e:EventData/e:Data[@Name="MainPathBootTime"]', $ns).'#text'
        Write-Output "BOOT|$totalMs|$mainMs|$($boot.TimeCreated.ToString('o'))"
      } catch {
        if ($_.Exception -is [System.UnauthorizedAccessException] -or
            ($_.Exception.InnerException -and $_.Exception.InnerException -is [System.UnauthorizedAccessException])) {
          Write-Output 'STATUS|DENIED'
          return
        }
        Write-Output 'BOOT|0|0|'
      }

      try {
        $apps = Get-WinEvent -LogName $log -FilterXPath '*[System[EventID=101 or EventID=102 or EventID=103 or EventID=106 or EventID=109]]' -MaxEvents 50 -ErrorAction Stop
        foreach ($evt in $apps) {
          $xm = [xml]$evt.ToXml()
          $ns2 = New-Object Xml.XmlNamespaceManager($xm.NameTable)
          $ns2.AddNamespace('e','http://schemas.microsoft.com/win/2004/08/events/event')
          $appName = $xm.SelectSingleNode('//e:EventData/e:Data[@Name="Name"]', $ns2).'#text'
          $degradMs = $xm.SelectSingleNode('//e:EventData/e:Data[@Name="TotalTime"]', $ns2).'#text'
          if (-not $degradMs) { $degradMs = $xm.SelectSingleNode('//e:EventData/e:Data[@Name="DegradationTime"]', $ns2).'#text' }
          $filePath = $xm.SelectSingleNode('//e:EventData/e:Data[@Name="FriendlyName"]', $ns2).'#text'
          if (-not $filePath) { $filePath = $appName }
          if ($appName -and $degradMs) {
            Write-Output "APP|$appName|$degradMs|$filePath"
          }
        }
      } catch {}
    `

    const { stdout } = await execFileAsync('powershell', psArgs(bootScript), {
      timeout: 15000,
      windowsHide: true
    })

    const lines = stdout
      .trim()
      .split('\n')
      .map((l: string) => l.trim())
      .filter(Boolean)

    // Check for access denied
    if (lines.some((l) => l === 'STATUS|DENIED')) {
      return { ...empty, needsAdmin: true }
    }

    let totalBootMs = 0
    let mainPathMs = 0
    let lastBootDate: string | null = null
    const entries: StartupBootEntry[] = []

    for (const line of lines) {
      const parts = line.split('|')
      if (parts[0] === 'BOOT') {
        totalBootMs = parseInt(parts[1], 10) || 0
        mainPathMs = parseInt(parts[2], 10) || 0
        lastBootDate = parts[3] || null
      } else if (parts[0] === 'APP') {
        const appName = parts[1]
        const delayMs = parseInt(parts[2], 10) || 0
        const filePath = parts[3] || appName
        if (delayMs > 0) {
          entries.push({
            name: appName,
            displayName: deriveDisplayName(appName, filePath),
            delayMs,
            // The event log gives a process and a delay, never an autostart
            // location — claiming HKCU Run here reported a registry entry that
            // may not exist.
            source: null,
            impact: delayMs > 3000 ? 'high' : delayMs > 1000 ? 'medium' : 'low'
          })
        }
      }
    }

    // Deduplicate by app name — the event log contains entries from multiple
    // boot sessions, so the same app appears many times. Keep the most recent
    // entry (first occurrence, since events are returned newest-first).
    const seen = new Map<string, StartupBootEntry>()
    for (const entry of entries) {
      const key = entry.name.toLowerCase()
      if (!seen.has(key)) {
        seen.set(key, entry)
      }
    }
    const deduped = Array.from(seen.values())

    // Sort by delay descending
    deduped.sort((a, b) => b.delayMs - a.delayMs)

    const startupAppsMs = deduped.reduce((sum, e) => sum + e.delayMs, 0)

    return {
      totalBootMs,
      lastBootDate,
      mainPathMs,
      startupAppsMs,
      entries: deduped,
      available: totalBootMs > 0 || deduped.length > 0,
      needsAdmin: false
    }
  } catch {
    return empty
  }
}

function estimateImpact(name: string, command?: string): StartupItem['impact'] {
  const lc = (name + ' ' + (command || '')).toLowerCase()
  const highImpact = [
    'chrome',
    'discord',
    'teams',
    'ms-teams',
    'slack',
    'steam',
    'edge',
    'msedge',
    'docker'
  ]
  const medImpact = ['spotify', 'onedrive', 'dropbox', 'adobe', 'notion', 'zoom', 'firefox']
  const noImpact = ['securityhealth', 'windowsdefender', 'securitycenter', 'windows defender']

  if (noImpact.some((k) => lc.includes(k))) return 'none'
  if (highImpact.some((k) => lc.includes(k))) return 'high'
  if (medImpact.some((k) => lc.includes(k))) return 'medium'
  return 'low'
}
