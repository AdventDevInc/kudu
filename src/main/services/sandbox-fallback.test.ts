import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

const h = vi.hoisted(() => ({
  switches: [] as string[],
  relaunch: vi.fn(),
  exit: vi.fn(),
  releaseSingleInstanceLock: vi.fn(),
  app: { isPackaged: true, version: '3.17.0' },
  dataDir: { value: '' }
}))

vi.mock('electron', () => ({
  app: {
    commandLine: { appendSwitch: (name: string) => h.switches.push(name) },
    get isPackaged() {
      return h.app.isPackaged
    },
    getVersion: () => h.app.version,
    relaunch: h.relaunch,
    exit: h.exit,
    releaseSingleInstanceLock: h.releaseSingleInstanceLock
  }
}))

vi.mock('./settings-store', () => ({ getDataDir: () => h.dataDir.value }))
vi.mock('./logger', () => ({ logInfo: vi.fn(), logError: vi.fn() }))

const markerPath = () => join(h.dataDir.value, '.disable-sandbox')
const writeMarker = (kudu: string, electron = process.versions.electron ?? '') =>
  writeFileSync(markerPath(), JSON.stringify({ kudu, electron }))

// Re-import per test so module-level state is fresh.
async function load() {
  vi.resetModules()
  return import('./sandbox-fallback')
}

const launchFailed = { reason: 'launch-failed', exitCode: 18 }
const originalPlatform = process.platform

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

describe('sandbox-fallback', () => {
  beforeEach(() => {
    h.dataDir.value = mkdtempSync(join(tmpdir(), 'kudu-sandbox-'))
    h.switches.length = 0
    h.relaunch.mockClear()
    h.exit.mockClear()
    h.releaseSingleInstanceLock.mockClear()
    h.app.isPackaged = true
    h.app.version = '3.17.0'
    process.argv = ['kudu.exe']
    delete process.env.KUDU_DISABLE_SANDBOX
    setPlatform('win32')
  })

  afterEach(() => {
    setPlatform(originalPlatform)
    rmSync(h.dataDir.value, { recursive: true, force: true })
  })

  it('keeps the sandbox by default', async () => {
    const { resolveSandboxFallback, getSandboxFallbackReason } = await load()
    expect(resolveSandboxFallback()).toBeNull()
    expect(getSandboxFallbackReason()).toBeNull()
  })

  it('honors --no-sandbox and KUDU_DISABLE_SANDBOX', async () => {
    process.argv = ['kudu.exe', '--no-sandbox']
    expect((await load()).resolveSandboxFallback()).toBe('flag')
    process.argv = ['kudu.exe']
    process.env.KUDU_DISABLE_SANDBOX = '1'
    expect((await load()).resolveSandboxFallback()).toBe('env')
  })

  it('honors a marker written by the same Kudu and Electron build', async () => {
    writeMarker('3.17.0')
    const { resolveSandboxFallback, getSandboxFallbackReason } = await load()
    expect(resolveSandboxFallback()).toBe('marker')
    expect(getSandboxFallbackReason()).toBe('marker')
  })

  it.each([
    ['Kudu', () => writeMarker('3.16.0')],
    ['Electron', () => writeMarker('3.17.0', '0.0.0')],
    ['unreadable', () => writeFileSync(markerPath(), '')]
  ])('discards a %s-mismatched marker so the sandbox is retried', async (_label, write) => {
    write()
    const { resolveSandboxFallback } = await load()
    expect(resolveSandboxFallback()).toBeNull()
    expect(existsSync(markerPath())).toBe(false)
  })

  it('appends --no-sandbox', async () => {
    const { applySandboxFallbackSwitches } = await load()
    applySandboxFallbackSwitches('marker')
    expect(h.switches).toEqual(['no-sandbox'])
  })

  it('persists a versioned marker and relaunches once with --no-sandbox', async () => {
    process.argv = ['kudu.exe', '--startup']
    const { resolveSandboxFallback, recoverFromSandboxLaunchFailure } = await load()
    resolveSandboxFallback()

    expect(recoverFromSandboxLaunchFailure(launchFailed)).toBe(true)
    expect(JSON.parse(readFileSync(markerPath(), 'utf8'))).toEqual({
      kudu: '3.17.0',
      electron: process.versions.electron ?? ''
    })
    expect(h.releaseSingleInstanceLock).toHaveBeenCalledTimes(1)
    expect(h.relaunch).toHaveBeenCalledWith({ args: ['--startup', '--no-sandbox'] })
    expect(h.exit).toHaveBeenCalledWith(0)
    expect(h.releaseSingleInstanceLock.mock.invocationCallOrder[0]).toBeLessThan(
      h.relaunch.mock.invocationCallOrder[0]
    )

    expect(recoverFromSandboxLaunchFailure(launchFailed)).toBe(false)
    expect(h.relaunch).toHaveBeenCalledTimes(1)
  })

  it('does not relaunch when the sandbox is already disabled', async () => {
    writeMarker('3.17.0')
    const { resolveSandboxFallback, recoverFromSandboxLaunchFailure } = await load()
    resolveSandboxFallback()
    expect(recoverFromSandboxLaunchFailure(launchFailed)).toBe(false)
    expect(h.relaunch).not.toHaveBeenCalled()
  })

  it.each([
    ['a crash', () => ({ reason: 'crashed', exitCode: 1 }), () => {}],
    ['another platform', () => launchFailed, () => setPlatform('linux')],
    ['development builds', () => launchFailed, () => (h.app.isPackaged = false)]
  ])('does not relaunch for %s', async (_label, details, arrange) => {
    arrange()
    const { resolveSandboxFallback, recoverFromSandboxLaunchFailure } = await load()
    resolveSandboxFallback()
    expect(recoverFromSandboxLaunchFailure(details())).toBe(false)
    expect(h.relaunch).not.toHaveBeenCalled()
    expect(existsSync(markerPath())).toBe(false)
  })
})
