import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'

const execFileSyncMock = vi.fn()
const logInfoMock = vi.fn()
const logErrorMock = vi.fn()

vi.mock('child_process', () => ({
  execFileSync: execFileSyncMock
}))

vi.mock('../../services/logger', () => ({
  logInfo: logInfoMock,
  logError: logErrorMock
}))

const label = (rid: number): string =>
  [
    '"Everyone","Well-known group","S-1-1-0","Mandatory group, Enabled by default, Enabled group"',
    '"BUILTIN\\Administrators","Alias","S-1-5-32-544","Mandatory group, Enabled by default, Enabled group, Group owner"',
    `"Mandatory Label\\Some Mandatory Level","Label","S-1-16-${rid}",""`
  ].join('\r\n')

const isWhoami = (file: string): boolean => /\\System32\\whoami\.exe$/i.test(file)
const isPowerShell = (file: string): boolean =>
  /\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(file)

function respond(handlers: { whoami?: () => string; powershell?: () => string }): void {
  execFileSyncMock.mockImplementation((file: string) => {
    if (isWhoami(file) && handlers.whoami) return handlers.whoami()
    if (isPowerShell(file) && handlers.powershell) return handlers.powershell()
    throw new Error(`unexpected command ${file}`)
  })
}

async function isAdmin(): Promise<boolean> {
  const { createWin32Elevation } = await import('./elevation')
  return createWin32Elevation().isAdmin()
}

describe('win32 elevation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset the module-level cache by re-importing fresh each time
    vi.resetModules()
    vi.stubEnv('SystemRoot', 'C:\\Windows')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reports elevated from a High Mandatory Level token without PowerShell', async () => {
    respond({ whoami: () => label(12288) })

    expect(await isAdmin()).toBe(true)
    expect(execFileSyncMock).toHaveBeenCalledTimes(1)
    const [file, args, options] = execFileSyncMock.mock.calls[0]
    expect(file).toBe('C:\\Windows\\System32\\whoami.exe')
    expect(args).toEqual(['/groups', '/fo', 'csv', '/nh'])
    expect(options).toMatchObject({ windowsHide: true, encoding: 'utf8' })
    expect(logInfoMock).toHaveBeenCalledWith(expect.stringContaining('elevated (via whoami)'))
  })

  it('reports elevated when running as SYSTEM', async () => {
    respond({ whoami: () => label(16384) })
    expect(await isAdmin()).toBe(true)
  })

  it('reports not elevated from a Medium Mandatory Level token without PowerShell', async () => {
    // A UAC-filtered admin token still lists BUILTIN\Administrators (deny-only).
    respond({ whoami: () => label(8192) })

    expect(await isAdmin()).toBe(false)
    expect(execFileSyncMock).toHaveBeenCalledTimes(1)
  })

  it('falls back to PowerShell when whoami fails', async () => {
    respond({
      whoami: () => {
        throw new Error('spawn ENOENT')
      },
      powershell: () => 'KUDU_ELEVATED=True\r\n'
    })

    expect(await isAdmin()).toBe(true)
    const [file, args, options] = execFileSyncMock.mock.calls[1]
    expect(file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(args).toEqual(expect.arrayContaining(['-NoProfile', '-NonInteractive', '-Command']))
    expect(args.at(-1)).toContain('WindowsIdentity]::GetCurrent()')
    expect(args.at(-1)).toContain('WindowsBuiltInRole]::Administrator')
    expect(options.timeout).toBeGreaterThan(5000)
    expect(logErrorMock).toHaveBeenCalledWith(expect.stringContaining('whoami failed'))
    expect(logInfoMock).toHaveBeenCalledWith(expect.stringContaining('via PowerShell'))
  })

  it('falls back to PowerShell when whoami output has no mandatory label', async () => {
    respond({ whoami: () => 'unexpected', powershell: () => 'KUDU_ELEVATED=False' })
    expect(await isAdmin()).toBe(false)
    expect(execFileSyncMock).toHaveBeenCalledTimes(2)
  })

  it('does not read a PowerShell script failure as a definitive answer', async () => {
    // e.g. constrained language mode blocks the .NET calls and prints nothing.
    respond({ whoami: () => '', powershell: () => '' })

    expect(await isAdmin()).toBe(false)
    expect(logErrorMock).toHaveBeenCalledWith(
      expect.stringContaining('PowerShell returned no result')
    )
    expect(logErrorMock).toHaveBeenCalledWith(
      expect.stringContaining('could not determine elevation')
    )
  })

  it('reports not elevated when neither check can run', async () => {
    execFileSyncMock.mockImplementation(() => {
      throw new Error('blocked by policy')
    })
    expect(await isAdmin()).toBe(false)
    expect(execFileSyncMock).toHaveBeenCalledTimes(2)
  })

  it('does not depend on the Server service through net session', async () => {
    respond({ whoami: () => label(12288) })
    await isAdmin()
    expect(execFileSyncMock).not.toHaveBeenCalledWith('net', ['session'], expect.anything())
  })

  it('caches the result after first call', async () => {
    respond({ whoami: () => label(12288) })

    const { createWin32Elevation } = await import('./elevation')
    const elevation = createWin32Elevation()

    elevation.isAdmin()
    elevation.isAdmin()
    elevation.isAdmin()

    expect(execFileSyncMock).toHaveBeenCalledTimes(1)
  })

  it('parses the mandatory level from whoami output', async () => {
    const { parseMandatoryLevel } = await import('./elevation')
    expect(parseMandatoryLevel(label(12288))).toBe(12288)
    expect(parseMandatoryLevel(label(8192))).toBe(8192)
    expect(parseMandatoryLevel('"Everyone","Well-known group","S-1-1-0",""')).toBeNull()
  })
})
