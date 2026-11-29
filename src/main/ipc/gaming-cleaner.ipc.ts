import { CLEANER_BATCH_SIZE } from '../../shared/cleaner-limits'
import { ipcMain } from 'electron'
import { IPC } from '../../shared/channels'
import { scanGaming } from '../services/gaming-scan'
import { cleanItems } from '../services/file-utils'
import { clearCachedCategory } from '../services/scan-cache'
import { CleanerType } from '../../shared/enums'
import type { ScanResult, CleanResult } from '../../shared/types'
import type { WindowGetter } from './index'
import { validateStringArray } from '../services/ipc-validation'

export function registerGamingCleanerIpc(getWindow: WindowGetter): void {
  ipcMain.handle(IPC.GAMING_SCAN, async (): Promise<ScanResult[]> => {
    const category = CleanerType.Gaming
    clearCachedCategory(category)
    const results = await scanGaming()

    const win = getWindow()
    if (win && !win.isDestroyed())
      win.webContents.send(IPC.SCAN_PROGRESS, {
        phase: 'scanning',
        category,
        currentPath: 'Gaming scan complete',
        progress: 100,
        itemsFound: results.reduce((s, r) => s + r.itemCount, 0),
        sizeFound: results.reduce((s, r) => s + r.totalSize, 0)
      })

    return results
  })

  ipcMain.handle(IPC.GAMING_CLEAN, async (_event, itemIds: string[]): Promise<CleanResult> => {
    const valid = validateStringArray(itemIds, CLEANER_BATCH_SIZE, 100)
    if (!valid) throw new Error('Invalid cleaner item IDs')
    return cleanItems(valid, (processed, total, currentPath, cleanedSize) => {
      const win = getWindow()
      if (win && !win.isDestroyed())
        win.webContents.send(IPC.SCAN_PROGRESS, {
          phase: 'cleaning',
          category: CleanerType.Gaming,
          currentPath,
          progress: (processed / total) * 100,
          itemsFound: total,
          sizeFound: cleanedSize
        })
    })
  })
}
