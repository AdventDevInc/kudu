import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join, normalize, resolve, sep } from 'path'
import { execFileSync } from 'child_process'
import { mkdirSync, utimesSync, writeFileSync } from 'fs'
import type { AppCacheDef } from '../platform/types'

const state = vi.hoisted(() => ({ exclusions: [] as string[] }))
vi.mock('./settings-store', () => ({
  getSettings: () => ({
    cleaner: { secureDelete: false, skipRecentMinutes: 60 },
    exclusions: state.exclusions
  })
}))
vi.mock('./scan-cache', () => ({ getCachedItems: () => [], removeCachedItems: () => {} }))

import { scanAppRule } from './file-utils'

type Platform = 'win32' | 'darwin' | 'linux'
const platforms: Platform[] = ['win32', 'darwin', 'linux']
let root: string
let variables: Record<string, string>

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kudu-ai-dev-rules-'))
  state.exclusions = []
  variables = {
    HOME: root,
    TMPDIR: join(root, 'temp'),
    CACHE: join(root, '.cache'),
    CONFIG: join(root, '.config'),
    APPDATA: join(root, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(root, 'AppData', 'Local'),
    CACHES: join(root, 'Library', 'Caches'),
    APP_SUPPORT: join(root, 'Library', 'Application Support')
  }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
}, 30_000)

async function rules(platform: Platform, catalog = 'apps.json'): Promise<AppCacheDef[]> {
  const source = await readFile(resolve('rules', platform, catalog), 'utf8')
  return JSON.parse(source).apps
}

// Exercise each platform's actual bundled targets on the host filesystem.
async function rule(platform: Platform, id: string, catalog = 'apps.json'): Promise<AppCacheDef> {
  const app = (await rules(platform, catalog)).find((entry) => entry.id === id)
  if (!app) throw new Error(`Missing ${platform} rule: ${id}`)
  return {
    ...app,
    paths: app.paths.map((path) =>
      normalize(
        path.replace(/\$\{([A-Z_]+)\}/g, (_, name) => {
          if (!variables[name]) throw new Error(`Unknown variable: ${name}`)
          return variables[name]
        })
      )
    )
  }
}

async function file(path: string, ageDays = 30): Promise<string> {
  if (!resolve(path).startsWith(resolve(root) + sep)) throw new Error('Fixture escaped its root')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.alloc(4096))
  const modified = new Date(Date.now() - ageDays * 86400000)
  await utimes(path, modified, modified)
  return path
}

describe.each(platforms)('%s AI and developer cleaner rules', (platform) => {
  const cacheVar =
    platform === 'win32' ? 'LOCALAPPDATA' : platform === 'darwin' ? 'CACHES' : 'CACHE'

  it('preserves Maven artifacts, unpacked Conda packages, Deno origin data, IDE history and Claude plugins', async () => {
    const maven = await file(join(root, '.m2/repository/local/tool.jar'))
    const conda = await Promise.all(['miniconda3', 'anaconda3', '.conda'].map((dir) =>
      file(join(root, dir, 'pkgs/package/lib/library.so'))
    ))
    const defs = await rules(platform)
    expect(defs.map((def) => def.id)).not.toContain('maven')
    expect(defs.map((def) => def.id)).not.toContain('conda')
    // Catch the same broad roots being reintroduced under another ID.
    const homePaths = defs
      .flatMap((def) => def.paths)
      .filter((path) => path.startsWith('${HOME}/'))
      .map((path) => normalize(path.replace('${HOME}', root)) + sep)
    for (const protectedPath of [maven, ...conda]) {
      expect(homePaths.some((base) => protectedPath.startsWith(base))).toBe(false)
    }

    const deno = join(variables[cacheVar], 'deno')
    const ide = join(variables[cacheVar], 'JetBrains', 'Idea2026.1')
    const claude = join(root, '.claude')
    await file(join(deno, 'location_data', 'origin', 'local_storage.sqlite'))
    await file(join(ide, 'LocalHistory', 'changes.storageData'))
    await file(join(claude, 'plugins/cache/marketplace/plugin/1.0/skills/SKILL.md'))
    for (const [id, allowed] of [
      ['deno', join(deno, 'gen')],
      ['jetbrains', join(ide, 'caches')],
      [platform === 'win32' ? 'claude-code-cache' : 'claude', join(claude, 'cache')]
    ]) {
      const old = await file(join(allowed, 'old'))
      await file(join(allowed, 'fresh'), 0)
      const result = await scanAppRule(await rule(platform, id), 'app')
      expect(result.items.map((item) => item.path)).toEqual([old])
    }
  })

  it('offers only old generated Godot preview filenames in direct cache roots', async () => {
    const base = join(variables[cacheVar], platform === 'linux' ? 'godot' : 'Godot')
    const hash = 'ab'.repeat(16)
    const stem = 'resthumb-' + hash
    const expected = []
    for (const suffix of ['.png', '_small.png', '.txt'])
      expected.push(await file(join(base, stem + suffix)))
    if (platform === 'win32')
      expected.push(await file(join(variables.TMPDIR, 'Godot', stem + '.txt')))
    await file(join(base, 'resthumb-' + '7'.repeat(32) + '.png'), 2)
    for (const name of [
      stem + '.png.bak',
      stem + '_large.png',
      stem + '0.txt',
      'resthumb-' + hash.slice(1) + '.txt',
      'resthumb-' + 'AB'.repeat(15) + 'CC.png',
      'resthumb-' + 'z'.repeat(32) + '.png',
      'nested/' + stem + '.png',
      'app_userdata/game/save.dat',
      'project.godot'
    ]) {
      await file(join(base, name))
    }
    const result = await scanAppRule(await rule(platform, 'godot-previews'), 'app')
    expect(result.items.map((item) => item.path).sort()).toEqual(expected.sort())
    expect(result.items.every((item) => item.regularFileOnly && item.recencyCutoff)).toBe(true)
    expect(result.hasMore).toBeUndefined()
  })

  if (platform !== 'win32') {
    it('preserves NuGet packages and plugin binaries while offering both generations of cache defaults', async () => {
      const nuget = join(root, '.local/share/NuGet')
      await file(join(root, '.nuget/packages/pkg/lib/assembly.dll'))
      await file(join(root, '.nuget/plugins/credential-provider.dll'))
      await file(join(nuget, 'NuGet.Config'))
      const expected = []
      for (const leaf of ['http-cache', 'plugin-cache', 'v3-cache', 'plugins-cache']) {
        expected.push(await file(join(nuget, leaf, 'old')))
        await file(join(nuget, leaf, 'fresh'), 2)
      }
      const result = await scanAppRule(await rule(platform, 'nuget'), 'app')
      expect(result.items.map((item) => item.path).sort()).toEqual(expected.sort())
    })
  }

  it('preserves LM Studio models, conversations, settings, and recent logs', async () => {
    const logs: string[] = []
    for (const home of [join(root, '.cache', 'lm-studio'), join(root, '.lmstudio')]) {
      for (const content of [
        'models/publisher/model/model.gguf',
        'conversations/chat.json',
        'settings.json',
        '.internal/state.json'
      ]) {
        await file(join(home, content))
      }
      logs.push(await file(join(home, 'server-logs', 'old.log')))
      await file(join(home, 'server-logs', 'recent.log'), 0)
    }

    const result = await scanAppRule(await rule(platform, 'lm-studio'), 'app')
    expect(result.items.map((item) => item.path).sort()).toEqual(logs.sort())
    expect(result.items.every((item) => item.selected)).toBe(true)
  })

  it('preserves Insomnia responses and user databases while offering old web cache', async () => {
    const app = await rule(platform, 'insomnia')
    const base = join(
      variables[
        platform === 'win32' ? 'APPDATA' : platform === 'darwin' ? 'APP_SUPPORT' : 'CONFIG'
      ],
      'Insomnia'
    )
    await file(join(base, 'responses', 'saved.response'))
    await file(join(base, 'insomnia.Response.db'))
    await file(join(base, 'insomnia.Request.db'))
    const old = await file(join(base, 'Cache', 'Cache_Data', 'old'))
    await file(join(base, 'Cache', 'Cache_Data', 'recent'), 0)

    expect((await scanAppRule(app, 'app')).items.map((item) => item.path)).toEqual([old])
  })

  it('preserves Hugging Face models and credentials and offers Xet caches once, as opt-in', async () => {
    const home = join(root, '.cache', 'huggingface')
    await file(join(home, 'hub', 'models--org--model', 'blobs', 'weights'))
    await file(join(home, 'hub', 'datasets--org--data', 'data.parquet'))
    await file(join(home, 'token'))
    const old = await file(join(home, 'xet', 'environment', 'chunk_cache', 'old'))
    await file(join(home, 'xet', 'environment', 'chunk_cache', 'recent'), 2)

    const app = await rule(platform, 'huggingface')
    const result = await scanAppRule(app, 'app')
    expect(new Set(app.paths).size).toBe(app.paths.length)
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ path: old, selected: false, cacheReset: true })
    expect(result.totalSize).toBe(4096)

    state.exclusions = [old]
    expect((await scanAppRule(app, 'app')).items).toEqual([])
  })

  it('preserves Antigravity history and settings while offering settled cache files', async () => {
    const base = join(
      variables[
        platform === 'win32' ? 'APPDATA' : platform === 'darwin' ? 'APP_SUPPORT' : 'CONFIG'
      ],
      'Antigravity'
    )
    await file(join(base, 'User', 'History', 'session.json'))
    await file(join(base, 'User', 'settings.json'))
    const old = await file(join(base, 'Cache', 'Cache_Data', 'old'))
    await file(join(base, 'Cache', 'Cache_Data', 'recent'), 0)

    expect(
      (await scanAppRule(await rule(platform, 'antigravity'), 'app')).items.map((item) => item.path)
    ).toEqual([old])
  })
})

it('requires opt-in for only the Heroic Flatpak GPU cache', async () => {
  const base = join(root, '.var/app/com.heroicgameslauncher.hgl/config/heroic')
  await file(join(base, 'store/installed.json'))
  await file(join(base, 'Local Storage/leveldb/state'))
  await file(join(base, 'GPUCache/fresh'), 2)
  const old = await file(join(base, 'GPUCache/old'))
  const native = await rule('linux', 'heroic', 'gaming.json')
  expect((await scanAppRule(native, 'gaming', { directoryItems: true })).items).toEqual([])
  const result = await scanAppRule(
    await rule('linux', 'heroic-flatpak-gpu', 'gaming.json'),
    'gaming',
    { directoryItems: true }
  )
  expect(result.items).toHaveLength(1)
  expect(result.items[0]).toMatchObject({ path: old, selected: false, cacheReset: true })
})

it('reports only listed bytes and marks actual overflow in the scanner and preview', async () => {
  const app = await rule(process.platform as Platform, 'godot-previews')
  const base = app.paths[0]
  mkdirSync(base, { recursive: true })
  const stale = new Date(Date.now() - 30 * 86_400_000)
  for (let i = 0; i < 5000; i++) {
    const path = join(base, 'resthumb-' + i.toString(16).padStart(32, '0') + '.txt')
    writeFileSync(path, 'x')
    utimesSync(path, stale, stale)
  }
  const last = await file(join(app.paths.at(-1)!, 'resthumb-' + 'f'.repeat(32) + '.txt'), 0)
  await writeFile(last, 'x')
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    LOCALAPPDATA: variables.LOCALAPPDATA,
    XDG_CACHE_HOME: variables.CACHE,
    TMP: variables.TMPDIR,
    TEMP: variables.TMPDIR,
    TMPDIR: variables.TMPDIR
  }
  const preview = () =>
    execFileSync(process.execPath, ['scripts/preview-rule.js', app.id], {
      env,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024
    })
  const full = await scanAppRule(app, 'app')
  expect(full.itemCount).toBe(5000)
  expect(full.totalSize).toBe(5000)
  expect(full.hasMore).toBeUndefined()
  expect(preview()).not.toContain('Partial result')

  await utimes(last, stale, stale)
  const partial = await scanAppRule(app, 'app')
  expect(partial).toMatchObject({
    itemCount: 5000,
    hasMore: true,
    descriptionKey: 'directFileLimitNote'
  })
  expect(partial.totalSize).toBe(partial.items.reduce((sum, item) => sum + item.size, 0))
  const output = preview()
  expect(output).toContain('Partial result')
  expect(output).toContain('Total: 5000 files, 4.9 KB')
}, 60_000)

it('cleans only known, settled Windows Ollama logs without traversing other app state', async () => {
  const base = join(variables.LOCALAPPDATA, 'Ollama')
  const expected: string[] = []
  for (const name of ['app.log', 'upgrade.log', 'server-1.log', 'server-5.log']) {
    expected.push(await file(join(base, name)))
  }
  await file(join(base, 'server.log'), 0)
  await file(join(base, 'config.json'))
  await file(join(base, 'models', 'weights'))
  await file(join(base, 'unrelated', 'server.log'))
  const result = await scanAppRule(await rule('win32', 'ollama-logs'), 'app')
  expect(result.items.map((item) => item.path).sort()).toEqual(expected.sort())
  expect(result.items.every((item) => typeof item.recencyCutoff === 'number')).toBe(true)
})

it('does not advertise a Linux Ollama file cleaner for journal-based logs', async () => {
  expect((await rules('linux')).some((app) => app.id === 'ollama-logs')).toBe(false)
})
