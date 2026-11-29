import { CleanerType } from '../../shared/enums'
import { isWindowsRollback } from '../../shared/rollback-policy'
import type { ScanResult } from '../../shared/types'
import type { CleanTarget } from '../platform/types'
import { applyCacheResetPolicy } from './cache-reset-policy'
import { resolveChildSubdirs, scanDirectory, scanMultipleDirectories } from './file-utils'
import type { ScanRecencyOptions } from './file-utils'
import { scanManagedCleanup } from './managed-cleanup'

// Windows Event Log uses Archive-<channel>-YYYY-MM-DD-HH-MM-SS-mmm.evtx.
const archiveName = /^Archive-.+-\d{4}(?:-\d{2}){5}-\d{3}\.evtx$/i

export async function scanSystemTarget(
  target: CleanTarget,
  skipRecentMinutes?: number
): Promise<ScanResult> {
  const category = CleanerType.System
  const { path, subcategory } = target
  if (target.cleanupAction) {
    return scanManagedCleanup(target.cleanupAction, category, subcategory, path)
  }

  const options: ScanRecencyOptions = {
    skipRecentMinutes,
    deepRecencyCheck: target.deepRecencyCheck === true
  }
  if (target.eventLogArchivesOnly) {
    options.includeRootEntry = (entry) => entry.isFile() && archiveName.test(entry.name)
  } else if (target.excludeChildren?.length) {
    const excluded = new Set(target.excludeChildren.map((name) => name.toLowerCase()))
    options.includeRootEntry = (entry) => !excluded.has(entry.name.toLowerCase())
  }

  const result = target.childSubdir
    ? await scanMultipleDirectories(
        await resolveChildSubdirs([path], target.childSubdir),
        category,
        subcategory,
        options
      )
    : await scanDirectory(path, category, subcategory, options)
  if (target.eventLogArchivesOnly) {
    for (const item of result.items) item.regularFileOnly = true
  }
  applyCacheResetPolicy(result, target.cacheReset)
  if (isWindowsRollback(target)) {
    result.descriptionKey = 'windowsRollbackWarning'
    for (const item of result.items) item.selected = false
  }
  return result
}
