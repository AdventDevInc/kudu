import { lstat, opendir, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { platform } from 'node:process'

const MAX_FILES = 5000
// The editor uses the lowercase MD5 of the resource path, even on Windows.
const GODOT_PREVIEW = /^resthumb-[0-9a-f]{32}(?:_small\.png|\.png|\.txt)$/u

export async function findDirectFiles(basePaths, match, isExcluded = () => false) {
  const normalize = platform === 'win32' ? (name) => name.toLowerCase() : (name) => name
  const names = new Set(match.names?.map(normalize))
  const matchesName = match.format === 'godot-preview'
    ? (name) => GODOT_PREVIEW.test(name)
    : (name) => names.has(normalize(name))
  const suffix = match.childDirSuffix && normalize(match.childDirSuffix)
  const blockers = new Set(match.skipIfChildExists?.map(normalize))
  const cutoff = Date.now() - match.minAgeDays * 86_400_000
  const files = []
  const seen = new Set()

  for (const base of basePaths) {
    try {
      if (isExcluded(base) || !(await lstat(base)).isDirectory()) continue
      const dirs = suffix
        ? (await readdir(base, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory() && normalize(entry.name).endsWith(suffix))
            .map((entry) => join(base, entry.name))
        : [base]

      for (const dir of dirs) {
        const key = normalize(resolve(dir))
        if (seen.has(key) || isExcluded(dir)) continue
        seen.add(key)
        try {
          if (!(await lstat(dir)).isDirectory()) continue
          if (blockers.size && (await readdir(dir)).some((name) => blockers.has(normalize(name)))) continue
          for await (const entry of await opendir(dir)) {
            if (!entry.isFile() || !matchesName(entry.name)) continue
            const path = join(dir, entry.name)
            if (isExcluded(path)) continue
            const stat = await lstat(path).catch(() => null)
            if (!stat?.isFile() || stat.mtimeMs > cutoff) continue
            // Only one additional eligible file proves the list is partial.
            if (files.length === MAX_FILES) return { files, cutoff, hasMore: true }
            files.push({ path, size: stat.size, lastModified: stat.mtimeMs })
          }
        } catch {
          // A candidate directory can disappear or become unreadable.
        }
      }
    } catch {
      // The application may be absent or its base directory inaccessible.
    }
  }
  return { files, cutoff, hasMore: false }
}
