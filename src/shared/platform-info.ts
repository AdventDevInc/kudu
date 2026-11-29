import type { PlatformInfo } from './types'

export function getPlatformInfo(platform: PlatformInfo['platform']): PlatformInfo {
  const isWin = platform === 'win32'
  return {
    platform,
    features: {
      registry: isWin,
      debloater: isWin,
      drivers: isWin,
      restorePoint: isWin,
      bootTrace: isWin,
      gameMode: isWin,
      firewallAudit: isWin,
      contextMenu: isWin
    }
  }
}
