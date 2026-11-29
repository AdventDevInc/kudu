import { CleanerType } from '../../shared/enums'
import type { ScanResult } from '../../shared/types'
import { getPlatform } from '../platform'
import { scanAppRule } from './file-utils'
import { cacheItems } from './scan-cache'
import { scanSteamShaderCaches } from './steam-shader-cache'

export async function scanGaming(): Promise<ScanResult[]> {
  const results: ScanResult[] = []
  const category = CleanerType.Gaming
  const paths = getPlatform().paths
  for (const [rules, group] of [
    [paths.gamingPaths(), 'Launcher Caches'],
    [paths.gpuCachePaths(), 'GPU Shader Caches']
  ] as const) {
    for (const rule of rules) {
      try {
        const result = await scanAppRule(rule, category, { directoryItems: true, group })
        if (result.items.length) results.push(result)
      } catch {
        // Continue scanning other launchers and GPU caches.
      }
    }
  }
  results.push(...(await scanSteamShaderCaches(paths.steamLibraries())))
  for (const result of results) cacheItems(result.items)
  return results
}
