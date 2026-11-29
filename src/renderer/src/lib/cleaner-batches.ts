import type { CleanResult } from '@shared/types'

import { CLEANER_BATCH_SIZE } from '@shared/cleaner-limits'

export interface BatchedCleanResult {
  result: CleanResult
  error?: unknown
}

/**
 * Clean a bounded sequence of IDs while retaining the accounting from every
 * batch that completed before a later IPC failure.
 */
export async function cleanInBatches(
  ids: string[],
  clean: (batch: string[]) => Promise<CleanResult>,
  wholeBin = false
): Promise<BatchedCleanResult> {
  const result: CleanResult = {
    totalCleaned: 0,
    filesDeleted: 0,
    filesSkipped: 0,
    errors: [],
    needsElevation: false
  }

  // Recycle Bin IPC empties the whole bin regardless of the number of scanned IDs.
  const batchSize = wholeBin ? ids.length : CLEANER_BATCH_SIZE
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    try {
      const batch = await clean(ids.slice(offset, offset + batchSize))
      result.totalCleaned += batch.totalCleaned || 0
      result.filesDeleted += batch.filesDeleted || 0
      result.filesSkipped += batch.filesSkipped || 0
      for (const error of batch.errors ?? []) result.errors.push(error)
      if (batch.needsElevation) result.needsElevation = true
      if (batch.receiptSaved === false) result.receiptSaved = false
    } catch (error) {
      return { result, error }
    }
  }

  return { result }
}
