import { mkdir, mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDarwinPaths } from '../platform/darwin/paths'
import { createLinuxPaths } from '../platform/linux/paths'
import { createWin32Paths } from '../platform/win32/paths'
import { chromiumBrowsers, chromiumCacheTargets } from './chromium-cache'

const platforms = [
  {
    name: 'Windows',
    paths: createWin32Paths,
    stable: '/Google/Chrome/User Data',
    channels: [
      '/Google/Chrome Beta/User Data',
      '/Google/Chrome Dev/User Data',
      '/Google/Chrome SxS/User Data'
    ]
  },
  {
    name: 'macOS',
    paths: createDarwinPaths,
    stable: '/Google/Chrome',
    channels: ['/Google/Chrome Beta', '/Google/Chrome Dev', '/Google/Chrome Canary']
  },
  {
    name: 'Linux',
    paths: createLinuxPaths,
    stable: '/google-chrome',
    channels: ['/google-chrome-beta', '/google-chrome-unstable', '/google-chrome-canary']
  }
]

const fixtures: string[] = []
afterEach(async () => {
  for (const dir of fixtures.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe.each(platforms)('Chrome channels on $name', ({ name, paths, stable, channels }) => {
  it('discovers profile caches and preserves offline site storage in every channel', async () => {
    const config = paths().browserPaths()
    const browsers = chromiumBrowsers(config)
    const fixture = await mkdtemp(join(tmpdir(), 'kudu-chrome-'))
    fixtures.push(fixture)
    const labels = ['Chrome', 'Chrome Beta', 'Chrome Dev', 'Chrome Canary']
    for (const [index, suffix] of [stable, ...channels].entries()) {
      const label = labels[index]
      const browser = browsers.find((entry) => entry.label === label)!
      const base = config.chrome.base.replaceAll('\\', '/')
      expect(base.endsWith(stable)).toBe(true)
      expect(browser.base.replaceAll('\\', '/')).toBe(base.slice(0, -stable.length) + suffix)
      if (name === 'Windows') {
        expect(browser.cache).toBeUndefined()
      } else {
        const mirror = config.chrome.cache!.replaceAll('\\', '/')
        expect(mirror.endsWith(stable)).toBe(true)
        expect(browser.cache?.replaceAll('\\', '/')).toBe(mirror.slice(0, -stable.length) + suffix)
      }

      // Exercise real discovery with the shipped rules, entirely inside the fixture.
      const profileRoot = join(fixture, label, 'profiles')
      const cacheRoot = browser.cache ? join(fixture, label, 'mirror') : profileRoot
      const httpCache = join(
        cacheRoot,
        'Profile 2',
        'Cache',
        ...(name === 'Windows' ? ['Cache_Data'] : [])
      )
      const codeCache = join(profileRoot, 'Default', 'Code Cache')
      for (const path of [
        httpCache,
        codeCache,
        join(profileRoot, 'Profile 2', 'Service Worker', 'CacheStorage', 'offline-origin'),
        join(cacheRoot, 'Default', 'Service Worker', 'CacheStorage', 'offline-origin')
      ])
        await mkdir(path, { recursive: true })

      const targets = await chromiumCacheTargets({
        ...browser,
        base: profileRoot,
        cache: browser.cache ? cacheRoot : undefined,
        // Allow the Windows rules to run against a POSIX fixture in CI.
        profileCaches: browser.profileCaches.map((c) => ({
          ...c,
          dir: c.dir.replaceAll('\\', '/')
        }))
      })
      expect(targets).toEqual([
        { path: codeCache, label: `${label} - Default Code Cache` },
        { path: httpCache, label: `${label} - Profile 2 Cache` }
      ])
    }
  })
})
