import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile
} from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scanSteamShaderCaches } from './steam-shader-cache'
import { cleanItems } from './file-utils'
import { cacheItems, clearCache } from './scan-cache'
import { runCli } from '../cli'

const state = vi.hoisted(() => ({ roots: [] as string[], exclusions: [] as string[] }))
vi.mock('../platform', () => ({
  getPlatform: () => ({
    paths: {
      gamingPaths: () => [],
      gpuCachePaths: () => [],
      steamLibraries: () => state.roots,
      trashPath: () => null
    }
  })
}))
vi.mock('./settings-store', () => ({
  getSettings: () => ({ exclusions: state.exclusions, cleaner: { skipRecentMinutes: 60 } })
}))
vi.mock('./cleanup-receipts', () => ({
  createReceipt: () => ({ id: 'fixture', add: vi.fn(), measureVolumes: vi.fn(), finish: vi.fn() })
}))
vi.mock('electron', () => ({ app: { getVersion: () => 'test', exit: vi.fn() } }))
vi.mock('./cli-output', () => ({ flushCliOutput: vi.fn() }))

let root: string
let apps: string
async function file(path: string, age = 120) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.alloc(2048))
  const modified = new Date(Date.now() - age * 60_000)
  await utimes(path, modified, modified)
  return path
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'kudu-steam-')))
  state.roots = [join(root, 'Steam')]
  apps = join(state.roots[0], 'steamapps')
  await mkdir(apps, { recursive: true })
  state.exclusions = []
})
afterEach(async () => {
  clearCache()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

it('discovers default and secondary shader caches once and skips runtime trees, links and protected files', async () => {
  const secondary = join(root, 'Secondary')
  const secondaryApps = join(secondary, 'steamapps')
  const alias = join(root, 'Alias')
  await symlink(state.roots[0], alias, 'junction')
  state.roots.push(alias)
  const mainCache = join(apps, 'shadercache', '100')
  await file(join(mainCache, 'settled'))
  const otherCache = join(secondaryApps, 'shadercache', '200')
  const settled = await file(join(otherCache, 'old'))
  await file(join(otherCache, 'recent'), 1)
  const partial = join(apps, 'shadercache', '300')
  await file(join(partial, 'keep'))
  const eligible = await file(join(partial, 'eligible'))
  const legacyRoot = join(root, 'Legacy')
  const legacyCache = join(legacyRoot, 'steamapps', 'shadercache', '100')
  await file(join(legacyCache, 'shader.bin'))
  state.exclusions = [join(alias, 'steamapps', 'shadercache', '300', 'keep'), '*.reserved']
  await file(join(partial, 'data.reserved'))
  await file(join(apps, 'shadercache', 'misc', 'file'))
  const runtime = join(apps, 'common', 'Game', 'Game_Data', 'Mono')
  await file(join(runtime, '100', 'runtime'))
  await file(join(apps, 'common', 'Game', '_CommonRedist', 'DirectX', 'DXSETUP.exe'))
  await symlink(runtime, join(apps, 'shadercache', '400'), 'junction')
  const redirected = join(root, 'Redirected', 'steamapps')
  await mkdir(redirected, { recursive: true })
  await symlink(runtime, join(redirected, 'shadercache'), 'junction')
  await writeFile(join(apps, 'appmanifest_100.acf'), '"appid" "100"\n"name" "Example"')
  const vdfPath = (p: string) => p.replace(/\\/g, '\\\\')
  await writeFile(
    join(apps, 'libraryfolders.vdf'),
    [
      `"0" { "path" "${vdfPath(alias)}" }`,
      `"1" { "path" "${vdfPath(secondary)}" }`,
      `"2" "${vdfPath(legacyRoot)}"`,
      `"3" "${vdfPath(dirname(redirected))}"`,
      '"4" { "path" "relative" }'
    ].join('\n')
  )
  const results = await scanSteamShaderCaches(state.roots)
  expect(results.find((r) => r.subcategory === 'Example — Shader Cache')?.totalSize).toBe(4096)
  const items = results.flatMap((r) => r.items)
  expect(items.map((i) => i.path).sort()).toEqual([mainCache, legacyCache, settled, eligible].sort())
  expect(items.every((i) => i.cacheReset && !i.selected && Number.isFinite(i.recencyCutoff))).toBe(
    true
  )
})

it('rechecks local consent, descendant age, and redirected ancestors before deleting cached IDs', async () => {
  const shaders = join(apps, 'shadercache')
  const cached = await file(join(shaders, '100', 'shader.bin'))
  const scan = async () => {
    const [result] = await scanSteamShaderCaches(state.roots)
    cacheItems(result.items)
    return result.items[0].id
  }
  const id = await scan()
  expect((await cleanItems([id], undefined, 'cloud')).filesSkipped).toBe(1)
  await utimes(cached, new Date(), new Date())
  expect((await cleanItems([id])).errors[0].reason).toBe('recently-modified')
  await file(cached)
  const fresh = await scan()
  const runtime = join(apps, 'common', 'Game', 'Mono')
  const live = await file(join(runtime, '100', 'runtime.bin'))
  await rename(shaders, shaders + '-old')
  await symlink(runtime, shaders, 'junction')
  expect((await cleanItems([fresh])).errors[0].reason).toBe('path-changed')
  expect((await readFile(live)).length).toBe(2048)
})

it('preserves CLI scan coverage and cleans fixture shaders only with --include-cache-resets', async () => {
  const cached = await file(join(apps, 'shadercache', '100', 'shader.bin'))
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const cli = async (...flags: string[]) => {
    const previousArgs = process.argv
    try {
      process.argv = ['kudu', '--cli', ...flags, '--gaming', '--json']
      await runCli()
    } finally {
      process.argv = previousArgs
    }
  }
  await cli('scan')
  expect(out).toHaveBeenCalledWith(expect.stringContaining('Unknown (100)'))
  await cli('clean')
  expect((await readFile(cached)).length).toBe(2048)
  await cli('clean', '--include-cache-resets')
  await expect(readFile(cached)).rejects.toMatchObject({ code: 'ENOENT' })
})

describe.each(['linux', 'darwin', 'win32'])('%s catalog', (platform) => {
  it('supplies library roots and gives the per-game scanner sole ownership of shadercache', async () => {
    const load = async (name: string) =>
      JSON.parse(await readFile(join('rules', platform, name + '.json'), 'utf8'))
    const steam = await load('steam')
    expect(steam.libraries.length).toBeGreaterThan(0)
    expect(
      steam.libraries.every((path: string) => !path.toLowerCase().endsWith('/steamapps'))
    ).toBe(true)
    expect(steam).not.toHaveProperty('redistPatterns')
    const gaming = await load('gaming')
    expect(gaming.apps.flatMap((app: { paths: string[] }) => app.paths).join('\n')).not.toMatch(
      /steamapps\/shadercache/i
    )
  })
})
