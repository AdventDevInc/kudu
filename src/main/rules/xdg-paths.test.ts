import { homedir } from 'node:os'
import { posix } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('uses absolute XDG roots and falls back independently for a relative cache root', async () => {
  vi.stubEnv('XDG_CONFIG_HOME', '/profiles/config')
  vi.stubEnv('XDG_CACHE_HOME', 'relative-cache')
  vi.stubEnv('XDG_DATA_HOME', '/profiles/data')
  const { createLinuxPaths } = await import('../platform/linux/paths')
  const paths = createLinuxPaths()
  expect(paths.browserPaths().chrome.base).toBe('/profiles/config/google-chrome')
  expect(paths.browserPaths().firefox.cache).toBe(posix.join(homedir(), '.cache/mozilla/firefox'))
  expect(paths.trashPath()).toBe('/profiles/data/Trash/files')
})

it('resolves browser caches under an absolute XDG cache root', async () => {
  vi.stubEnv('XDG_CACHE_HOME', '/profiles/cache')
  const { createLinuxPaths } = await import('../platform/linux/paths')
  expect(createLinuxPaths().browserPaths().firefox.cache).toBe('/profiles/cache/mozilla/firefox')
})
