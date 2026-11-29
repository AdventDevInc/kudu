import { lstat, open, realpath } from 'fs/promises'
import { isAbsolute, join, sep } from 'path'

export type InstallerCause = { kind: 'busy'; processes: string[] } | { kind: 'machine-scope' }

// MSI logs can contain full paths, environment variables and installer properties.
// Return only recognised conditions and simple process names from the busy list.
function installerCause(text: string): InstallerCause | undefined {
  const lines = text.split(/\r?\n/)
  const busy = lines.findIndex((line) => /the following process\(es\) use .+:\s*$/i.test(line))
  if (busy !== -1) {
    const processes = new Set<string>()
    for (const line of lines.slice(busy + 1)) {
      if (!line.trim()) continue
      const match = /^\s*([\w][\w .+-]{0,63}) \(PID \d+\)\s*$/i.exec(line)
      if (!match || processes.size === 8) break
      processes.add(match[1])
    }
    return { kind: 'busy', processes: [...processes] }
  }
  if (
    /already installed for everyone\.\s+Choose Everyone to update it/i.test(text) &&
    /LaunchConditions\.\s+Return value 3\b/i.test(text)
  ) {
    return { kind: 'machine-scope' }
  }
}

function namedInstallerLog(appId: string, output: string): string | undefined {
  const local = process.env.LOCALAPPDATA
  if (!local || !isAbsolute(local) || /^[/\\]{2}/.test(local)) return
  const directory = join(
    local,
    'Packages',
    'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe',
    'LocalState',
    'DiagOutputDir'
  )
  const prefix = directory.toLowerCase() + sep
  for (const line of output.trimEnd().split('\n').reverse()) {
    const offset = line.toLowerCase().lastIndexOf(prefix)
    if (offset === -1 || (offset > 0 && !/[\s"']/.test(line[offset - 1]))) continue
    const name = line
      .slice(offset + prefix.length)
      .trimEnd()
      .replace(/["']$/, '')
    if (
      !name.toLowerCase().startsWith(appId.toLowerCase() + '.') ||
      !/^[\w.+-]{1,245}\.log$/i.test(name)
    )
      continue
    return join(directory, name)
  }
}

const TAIL_BYTES = 128 * 1024

/** Inspect only the current package's log explicitly named by WinGet. */
export async function readWingetInstallerCause(
  appId: string,
  output: string
): Promise<InstallerCause | undefined> {
  const path = namedInstallerLog(appId, output)
  if (!path) return
  try {
    // Reject redirected directories, symlinks and hard links. Verify the
    // opened handle still identifies the checked file before reading it.
    const info = await lstat(path, { bigint: true })
    if (!info.isFile() || info.nlink !== 1n || info.ino === 0n || (await realpath(path)) !== path)
      return
    const file = await open(path, 'r')
    try {
      const held = await file.stat({ bigint: true })
      if (!held.isFile() || held.ino !== info.ino || held.dev !== info.dev || held.nlink !== 1n)
        return
      // Start on a code unit boundary for Windows Installer's UTF-16LE logs.
      const size = Number(held.size)
      const start = Math.max(0, Math.ceil((size - TAIL_BYTES) / 2) * 2)
      const buffer = Buffer.alloc(size - start)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
      const tail = buffer.subarray(0, bytesRead)
      return installerCause(tail.toString(tail.includes(0) ? 'utf16le' : 'utf8'))
    } finally {
      await file.close()
    }
  } catch {
    // Missing, locked or rotated log: the interactive installer remains available.
    return
  }
}
