import { posix } from 'node:path'

/** XDG directory overrides must be absolute. Relative values use the spec defaults. */
export function linuxRuleRoots(home: string) {
  const root = (value: string | undefined, fallback: string) =>
    value && posix.isAbsolute(value) ? posix.normalize(value) : posix.join(home, fallback)
  return {
    CONFIG: root(process.env.XDG_CONFIG_HOME, '.config'),
    CACHE: root(process.env.XDG_CACHE_HOME, '.cache'),
    LOCAL_SHARE: root(process.env.XDG_DATA_HOME, '.local/share')
  }
}
