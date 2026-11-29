import { posix, win32 } from 'node:path'

// Only the catalog's audited defaults are candidates. NuGet accepts arbitrary
// paths for its overrides, including directories shared with unrelated tools.
export function isNuGetDefaultCache(path, platform, home, env) {
  const paths = platform === 'win32' ? win32 : posix
  const canonical = (value) => {
    const full = paths.resolve(value)
    return platform === 'win32' ? full.toLowerCase() : full
  }
  const target = canonical(path)
  const matchesDefault = (value, expected) =>
    !value || (paths.isAbsolute(value) && canonical(value) === canonical(expected))
  if (platform !== 'win32' && (
    !matchesDefault(env.DOTNET_CLI_HOME, home) ||
    !matchesDefault(env.XDG_DATA_HOME, paths.join(home, '.local/share'))
  )) return false

  if (env.NUGET_PACKAGES) {
    if (!paths.isAbsolute(env.NUGET_PACKAGES)) return false
    // Conservatively protect case variants on case-insensitive volumes.
    const packages = canonical(env.NUGET_PACKAGES).toLowerCase()
    const cache = target.toLowerCase()
    const contains = (parent, child) => {
      const rel = paths.relative(parent, child)
      return rel !== '..' && !rel.startsWith('..' + paths.sep) && !paths.isAbsolute(rel)
    }
    if (contains(packages, cache) || contains(cache, packages)) return false
  }

  switch (paths.basename(path)) {
    case 'http-cache':
    case 'v3-cache':
      return matchesDefault(env.NUGET_HTTP_CACHE_PATH, path)
    case 'plugin-cache':
    case 'plugins-cache':
      return matchesDefault(env.NUGET_PLUGINS_CACHE_PATH, path)
    default:
      return false
  }
}
