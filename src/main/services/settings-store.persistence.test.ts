import { describe, it, expect, afterAll, vi } from 'vitest'
import { tmpdir } from 'os'
import { join } from 'path'
import { rmSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs'
import { randomUUID } from 'crypto'

const TEST_DIR = join(tmpdir(), `kudu-test-${randomUUID()}`)

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => TEST_DIR
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString()
  }
}))

import {
  setSettings,
  getSettings,
  flushSettings,
  updateRegistryIgnoredTweaks,
  getMalwareAllowlist,
  addMalwareAllowlistEntry,
  removeMalwareAllowlistEntry,
  getWindowState,
  setWindowState
} from './settings-store'
import type { MalwareAllowlistEntry } from '../../shared/types'

describe('settings persistence — game mode toggle round-trip (issue #172)', () => {
  afterAll(() => {
    if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true })
  })

  it('keeps a game mode optimization disabled across a simulated restart', async () => {
    const initial = getSettings()
    expect(initial.gameMode.enabledOptimizations).toContain('svc-sysmain')

    const without = initial.gameMode.enabledOptimizations.filter((o) => o !== 'svc-sysmain')
    setSettings({
      gameMode: {
        ...initial.gameMode,
        enabledOptimizations: without
      }
    })
    await flushSettings()

    const afterRestart = getSettings()
    expect(afterRestart.gameMode.enabledOptimizations).not.toContain('svc-sysmain')
    expect(afterRestart.gameMode.enabledOptimizations).toEqual(without)
  })

  it('persists the dashboard view without changing the theme or cleaner settings', async () => {
    const initial = getSettings()
    expect(initial.dashboardView).toBe('simple')
    setSettings({ dashboardView: 'advanced' })
    await flushSettings()
    const persisted = JSON.parse(readFileSync(join(TEST_DIR, 'Kudu-Dev', 'config.json'), 'utf8'))
    expect(persisted.settings.dashboardView).toBe('advanced')
    expect(persisted.settings.theme).toBe(initial.theme)
    expect(persisted.settings.cleaner).toEqual(initial.cleaner)
    setSettings({ dashboardView: 'simple' })
    await flushSettings()
    expect(
      JSON.parse(readFileSync(join(TEST_DIR, 'Kudu-Dev', 'config.json'), 'utf8')).settings
        .dashboardView
    ).toBe('simple')
  })

  it('keeps an empty enabledOptimizations array empty across a simulated restart', async () => {
    setSettings({
      gameMode: {
        enabledOptimizations: [],
        customProcessKillList: [],
        autoDetect: false,
        autoDeactivate: true,
        customGameProcesses: []
      }
    })
    await flushSettings()

    const afterRestart = getSettings()
    expect(afterRestart.gameMode.enabledOptimizations).toEqual([])
  })

  it('rejects a failed dashboard preference write and allows the next save', async () => {
    const configPath = join(TEST_DIR, 'Kudu-Dev', 'config.json')
    rmSync(configPath)
    mkdirSync(configPath)
    try {
      await expect(setSettings({ dashboardView: 'advanced' })).rejects.toBeDefined()
    } finally {
      rmSync(configPath, { recursive: true, force: true })
    }
    await setSettings({ dashboardView: 'advanced' })
    expect(JSON.parse(readFileSync(configPath, 'utf8')).settings.dashboardView).toBe('advanced')
  })

  it('defaults registryIgnoredTweaks to an empty array', () => {
    expect(getSettings().registryIgnoredTweaks).toEqual([])
  })

  it('remembers an ignored registry tweak across a simulated restart (issue #172)', async () => {
    const sig = 'hklm\\system\\currentcontrolset\\services\\sysmain|start'
    updateRegistryIgnoredTweaks([sig], true)
    await flushSettings()
    expect(getSettings().registryIgnoredTweaks).toEqual([sig])

    // Un-ignoring (re-selecting) clears it again.
    updateRegistryIgnoredTweaks([sig], false)
    await flushSettings()
    expect(getSettings().registryIgnoredTweaks).toEqual([])
  })

  it('merges ignore deltas atomically without dropping earlier signatures', async () => {
    const a = 'hklm\\a|start'
    const b = 'hklm\\b|start'
    // Two independent toggles (e.g. fired back-to-back) must both survive —
    // the second must not overwrite the first with a stale base (issue #172).
    updateRegistryIgnoredTweaks([a], true)
    updateRegistryIgnoredTweaks([b], true)
    await flushSettings()
    expect(getSettings().registryIgnoredTweaks.sort()).toEqual([a, b])

    // Removing one leaves the other intact.
    updateRegistryIgnoredTweaks([a], false)
    await flushSettings()
    expect(getSettings().registryIgnoredTweaks).toEqual([b])
  })
})

describe('window geometry persistence (issue #270)', () => {
  afterAll(() => {
    if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true })
  })

  it('has no window state on a fresh install', () => {
    expect(getWindowState()).toBeNull()
  })

  it('survives a simulated restart', async () => {
    await setWindowState({ x: 120, y: 80, width: 1310, height: 880, isMaximized: false })
    expect(getWindowState()).toEqual({
      x: 120,
      y: 80,
      width: 1310,
      height: 880,
      isMaximized: false
    })
  })

  it('replaces the previous geometry rather than merging with it', async () => {
    await setWindowState({ width: 1000, height: 640, isMaximized: true })
    const state = getWindowState()
    expect(state).toEqual({ width: 1000, height: 640, isMaximized: true })
    // A later save without a position must not resurrect the stale one.
    expect(state?.x).toBeUndefined()
  })

  it('does not clobber a concurrent settings write', async () => {
    setSettings({ minimizeToTray: true })
    void setWindowState({ x: 5, y: 5, width: 1200, height: 700, isMaximized: false })
    await flushSettings()

    expect(getSettings().minimizeToTray).toBe(true)
    expect(getWindowState()).toMatchObject({ width: 1200, height: 700 })
  })
})

describe('startup tray preference persistence', () => {
  it('defaults off and survives a simulated restart', async () => {
    const initial = getSettings()
    expect(initial.startMinimizedToTray).toBe(false)

    await setSettings({ startMinimizedToTray: true })
    expect(getSettings().startMinimizedToTray).toBe(true)

    const persisted = JSON.parse(readFileSync(join(TEST_DIR, 'Kudu-Dev', 'config.json'), 'utf8'))
    expect(persisted.settings.startMinimizedToTray).toBe(true)
  })

  it('does not overwrite an encrypted API key when the keyring is unavailable', () => {
    const configPath = join(TEST_DIR, 'Kudu-Dev', 'config.json')
    const persisted = JSON.parse(readFileSync(configPath, 'utf8'))
    persisted.settings.minimizeToTray = true
    delete persisted.settings.startMinimizedToTray
    persisted.settings.cloud.apiKey = 'v1:enc:preserve-this-ciphertext'
    writeFileSync(configPath, JSON.stringify(persisted, null, 2), 'utf8')

    const settings = getSettings()

    expect(settings.startMinimizedToTray).toBe(true)
    expect(settings.cloud.apiKey).toBe('')
    expect(JSON.parse(readFileSync(configPath, 'utf8')).settings.cloud.apiKey).toBe(
      'v1:enc:preserve-this-ciphertext'
    )
  })
})

describe('cloud remote command defaults (opt-in)', () => {
  afterAll(() => {
    if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true })
  })

  it('defaults remote power/cleanup/installs/config to off', () => {
    const cloud = getSettings().cloud
    expect(cloud.allowRemotePower).toBe(false)
    expect(cloud.allowRemoteCleanup).toBe(false)
    expect(cloud.allowRemoteInstalls).toBe(false)
    expect(cloud.allowRemoteConfig).toBe(false)
  })
})

describe('malware allowlist (false positives)', () => {
  afterAll(() => {
    if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true })
  })

  const entry = (
    sha256: string,
    over: Partial<MalwareAllowlistEntry> = {}
  ): MalwareAllowlistEntry => ({
    sha256,
    path: `C:/Games/${sha256}.exe`,
    fileName: `${sha256}.exe`,
    detectionName: 'Heuristic.Suspicious.PE',
    addedAt: 1,
    ...over
  })

  it('defaults the allowlist to an empty array', () => {
    expect(getMalwareAllowlist()).toEqual([])
  })

  it('adds an entry that survives a simulated restart', async () => {
    addMalwareAllowlistEntry(entry('aaa'))
    await flushSettings()
    const list = getMalwareAllowlist()
    expect(list).toHaveLength(1)
    expect(list[0].sha256).toBe('aaa')
  })

  it('de-dupes by content hash, refreshing the existing entry', async () => {
    addMalwareAllowlistEntry(entry('aaa', { path: 'C:/Moved/Gw.exe', fileName: 'Gw.exe' }))
    await flushSettings()
    const list = getMalwareAllowlist()
    expect(list.filter((e) => e.sha256 === 'aaa')).toHaveLength(1)
    expect(list.find((e) => e.sha256 === 'aaa')?.fileName).toBe('Gw.exe')
  })

  it('removes an entry by hash', async () => {
    addMalwareAllowlistEntry(entry('bbb'))
    await flushSettings()
    expect(getMalwareAllowlist().some((e) => e.sha256 === 'bbb')).toBe(true)

    removeMalwareAllowlistEntry('bbb')
    await flushSettings()
    expect(getMalwareAllowlist().some((e) => e.sha256 === 'bbb')).toBe(false)
  })

  it('merges concurrent adds without dropping earlier entries', async () => {
    addMalwareAllowlistEntry(entry('c1'))
    addMalwareAllowlistEntry(entry('c2'))
    await flushSettings()
    const hashes = getMalwareAllowlist().map((e) => e.sha256)
    expect(hashes).toContain('c1')
    expect(hashes).toContain('c2')
  })
})
