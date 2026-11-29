import { randomUUID } from 'crypto'
import { homedir } from 'os'
import { isAbsolute, join, resolve } from 'path'
import { lstat } from 'fs/promises'
import type { ManagedCleanupAction, ScanItem, ScanResult } from '../../shared/types'
import { execTracked } from './exec-utf8'
import { getSettings } from './settings-store'
import { isAdmin } from './elevation'
import { discoverDockerCleanup, pruneDockerBuildCache } from './docker-cache-cleanup'
import { inspectJournalCleanup, JOURNAL_ROOT, vacuumJournalCleanup } from './journal-cleanup'
import { validatePreCommitStore } from './database-optimizer'

const actions = new Set<string>([
  'uv-prune',
  'pnpm-prune',
  'pre-commit-gc',
  'windows-components',
  'delivery-optimization',
  'docker-build-prune',
  'journal-vacuum'
])
const windowsAction = (action: ManagedCleanupAction) =>
  action === 'windows-components' || action === 'delivery-optimization'
const systemExe = (name: string) => join(process.env.SystemRoot || 'C:\\Windows', 'System32', name)

// Only fixed, built-in commands are executed. Rules cannot supply a command,
// shell fragment, executable path, or arguments. Run outside any project so
// package-manager project configuration cannot change the selected operation.
async function packageCommand(action: 'uv-prune' | 'pnpm-prune', prune: boolean) {
  if (action === 'uv-prune')
    return execTracked('uv', ['cache', prune ? 'prune' : 'dir'], {
      timeout: prune ? 300_000 : 10_000,
      cwd: homedir()
    })
  const args = ['store', prune ? 'prune' : 'path']
  if (process.platform === 'win32') {
    return execTracked(
      systemExe('cmd.exe'),
      ['/d', '/s', '/c', prune ? 'pnpm store prune' : 'pnpm store path'],
      { timeout: prune ? 300_000 : 10_000, cwd: homedir() }
    )
  }
  return execTracked('pnpm', args, { timeout: prune ? 300_000 : 10_000, cwd: homedir() })
}

async function preCommitCache(): Promise<string> {
  // pre-commit resolves PRE_COMMIT_HOME first, then XDG_CACHE_HOME, on all platforms.
  const path =
    process.env.PRE_COMMIT_HOME ||
    join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'pre-commit')
  if (!isAbsolute(path)) throw new Error('The pre-commit cache location must be absolute.')
  const directory = await lstat(path)
  if (
    !directory.isDirectory() ||
    directory.isSymbolicLink() ||
    !(await lstat(join(path, 'db.db'))).isFile()
  )
    throw new Error('No existing pre-commit cache was found.')
  const directoryPath = resolve(path)
  await validatePreCommitStore(join(directoryPath, 'db.db'))
  return directoryPath
}

export async function scanManagedCleanup(
  action: ManagedCleanupAction,
  category: string,
  label: string,
  fallbackPath: string
): Promise<ScanResult> {
  const empty: ScanResult = { category, subcategory: label, items: [], totalSize: 0, itemCount: 0 }
  // Native tools cannot honor arbitrary Kudu exclusions; never bypass them.
  if (!actions.has(action) || (getSettings().exclusions ?? []).length) return empty
  let path = fallbackPath
  let dockerTarget: ScanItem['dockerTarget']
  try {
    if (action === 'pre-commit-gc') {
      if (isAdmin()) return empty
      path = await preCommitCache()
      await execTracked('pre-commit', ['--version'], { cwd: homedir(), timeout: 10_000 })
    } else if (action === 'journal-vacuum') {
      if (process.platform !== 'linux' || !isAdmin() || path !== JOURNAL_ROOT) return empty
      await inspectJournalCleanup()
      label = `${label} — archived logs: 30-day / 1 GB limits`
    } else if (action === 'docker-build-prune') {
      dockerTarget = await discoverDockerCleanup()
      path = `Docker: ${dockerTarget.context} (engine builder)`
      label = `${label} — ${dockerTarget.context} (unused 7 days; keep 10 GB)`
    } else if (windowsAction(action)) {
      if (process.platform !== 'win32' || !isAdmin()) return empty
      if (action === 'delivery-optimization') {
        await execTracked(
          systemExe('WindowsPowerShell/v1.0/powershell.exe'),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "$ErrorActionPreference='Stop'; Get-Command Delete-DeliveryOptimizationCache -ErrorAction Stop | Out-Null"
          ],
          { timeout: 10_000 }
        )
      } else await lstat(systemExe('dism.exe'))
    } else {
      path = (await packageCommand(action as 'uv-prune' | 'pnpm-prune', false)).stdout.trim()
      if (!isAbsolute(path) || path.includes('\n') || path.includes('\r')) return empty
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink()) return empty
    }
  } catch {
    return empty
  }
  return {
    ...empty,
    subcategory: label,
    group: 'Optional maintenance',
    itemCount: 1,
    items: [
      {
        id: randomUUID(),
        path,
        size: 0,
        category,
        subcategory: label,
        lastModified: 0,
        selected: false,
        cleanupAction: action,
        ...(dockerTarget ? { dockerTarget } : {})
      }
    ]
  }
}

const running = new Set<ManagedCleanupAction>()
export async function runManagedCleanup(
  item: ScanItem
): Promise<{ success: boolean; reason?: string }> {
  const action = item.cleanupAction
  if (!action || !actions.has(action)) return { success: false, reason: 'unsupported-cleanup' }
  if ((getSettings().exclusions ?? []).length)
    return {
      success: false,
      reason: 'Native cleanup cannot honor file exclusions; use ordinary file cleanup instead.'
    }
  if (running.has(action)) return { success: false, reason: 'in-use' }
  if (windowsAction(action) && (process.platform !== 'win32' || !isAdmin()))
    return { success: false, reason: 'permission-denied' }
  if (action === 'journal-vacuum' && (process.platform !== 'linux' || !isAdmin()))
    return { success: false, reason: 'permission-denied' }
  running.add(action)
  try {
    if (action === 'pre-commit-gc') {
      if (isAdmin())
        return { success: false, reason: 'Run pre-commit maintenance without elevation.' }
      const cache = await preCommitCache()
      if (cache !== item.path)
        return { success: false, reason: 'Cache location changed; scan again.' }
      await execTracked('pre-commit', ['gc'], {
        cwd: homedir(),
        timeout: 300_000,
        env: { ...process.env, PRE_COMMIT_HOME: cache }
      })
    } else if (action === 'journal-vacuum') {
      await vacuumJournalCleanup(item.path)
    } else if (action === 'docker-build-prune') {
      await pruneDockerBuildCache(item.dockerTarget)
    } else if (action === 'uv-prune' || action === 'pnpm-prune') {
      const current = (await packageCommand(action, false)).stdout.trim()
      if (!isAbsolute(current) || resolve(current) !== resolve(item.path))
        return { success: false, reason: 'Cache location changed; scan again.' }
      await packageCommand(action, true)
    } else if (action === 'windows-components') {
      // Deliberately omit ResetBase, which disables uninstalling installed updates.
      await execTracked(
        systemExe('dism.exe'),
        ['/Online', '/Cleanup-Image', '/StartComponentCleanup', '/NoRestart'],
        { timeout: 3_600_000 }
      )
    } else {
      // Pinned files are deliberately preserved by omitting IncludePinnedFiles.
      await execTracked(
        systemExe('WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference='Stop'; Delete-DeliveryOptimizationCache -Force -ErrorAction Stop"
        ],
        { timeout: 300_000 }
      )
    }
    return { success: true }
  } catch (err: any) {
    // Native tools own their accounting; never call their entire cache reclaimed.
    return {
      success: false,
      reason: err.killed
        ? 'Cleanup timed out.'
        : String(err.message || 'Native cleanup failed.').slice(0, 500)
    }
  } finally {
    running.delete(action)
  }
}
