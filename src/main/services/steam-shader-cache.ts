import { lstat, readdir, readFile } from 'fs/promises'
import { isAbsolute, join } from 'path'
import { CleanerType } from '../../shared/enums'
import type { ScanResult } from '../../shared/types'
import { applyCacheResetPolicy } from './cache-reset-policy'
import { expandExclusions, isExcluded, resolveScanRoot, scanDirectoriesAsItems } from './file-utils'
import { getSettings } from './settings-store'

async function readSteamMetadata(path: string, exclusions: string[]): Promise<string> {
  if (isExcluded(path, exclusions)) return ''
  try {
    const info = await lstat(path)
    if (info.isFile() && info.size <= 4 * 1024 * 1024) return await readFile(path, 'utf8')
  } catch {
    // An offline library or a missing game manifest is normal.
  }
  return ''
}

/** Resolve aliases of the library root, but never follow links inside steamapps. */
async function addLibrary(root: string, exclusions: string[], libraries: Map<string, string>) {
  if (!isAbsolute(root) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(root)))
    return
  const real = await resolveScanRoot(root, exclusions)
  if (!real) return
  const apps = join(real, 'steamapps')
  if (isExcluded(apps, exclusions)) return
  try {
    const info = await lstat(apps, { bigint: true })
    if (!info.isDirectory()) return
    const canonical = process.platform === 'win32' ? apps.toLowerCase() : apps
    const key = info.ino === 0n ? canonical : `${info.dev}:${info.ino}`
    if (!libraries.has(key)) libraries.set(key, apps)
  } catch {
    // The library may be unmounted.
  }
}

export async function scanSteamShaderCaches(roots: string[]): Promise<ScanResult[]> {
  const exclusions = await expandExclusions(getSettings().exclusions)
  const libraries = new Map<string, string>()
  for (const root of roots) await addLibrary(root, exclusions, libraries)
  // Only configured installations supply library manifests. Secondary libraries
  // contribute shader caches, not another list of directories to discover.
  for (const apps of [...libraries.values()]) {
    const manifest = await readSteamMetadata(join(apps, 'libraryfolders.vdf'), exclusions)
    // Older manifests store a library path directly under its numeric index.
    for (const match of manifest.matchAll(/"(?:path|\d+)"\s+"([^"\r\n]+)"/g))
      await addLibrary(match[1].replace(/\\\\/g, '\\'), exclusions, libraries)
  }

  const games = new Map<string, { name?: string; directories: string[] }>()
  for (const apps of libraries.values()) {
    const shaders = join(apps, 'shadercache')
    if (isExcluded(shaders, exclusions)) continue
    try {
      if (!(await lstat(shaders)).isDirectory()) continue
      for (const entry of await readdir(shaders, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue
        const directory = join(shaders, entry.name)
        if (isExcluded(directory, exclusions)) continue
        const game = games.get(entry.name) ?? { directories: [] }
        if (!game.name) {
          const metadata = await readSteamMetadata(
            join(apps, `appmanifest_${entry.name}.acf`),
            exclusions
          )
          game.name = metadata.match(/"name"\s+"([^"\r\n]+)"/)?.[1]
        }
        game.directories.push(directory)
        games.set(entry.name, game)
      }
    } catch {
      // Other libraries remain available when a cache is missing or inaccessible.
    }
  }

  const results: ScanResult[] = []
  for (const [id, game] of games) {
    const result = await scanDirectoriesAsItems(
      game.directories,
      CleanerType.Gaming,
      `${game.name || `Unknown (${id})`} — Shader Cache`
    )
    if (result.items.length > 0) {
      for (const item of result.items) item.requireCanonicalPath = true
      results.push(applyCacheResetPolicy(result, true))
    }
  }
  return results
}
