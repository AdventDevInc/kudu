import { CleanerType } from '@shared/enums'
import type { CleanResult, ScanHistoryCategory, ScanHistoryEntry, ScanResult } from '@shared/types'
import { cleanInBatches } from './cleaner-batches'
import { bulkCleanIds } from './cleaner-results'

/** One-click cleaning cannot provide the per-group consent rollback removal needs. */
export function dashboardCleanIds(results: ScanResult[], excluded: Set<string>): string[] {
  return results.filter((result) => !excluded.has(result.subcategory)).flatMap(bulkCleanIds)
}

export interface DashboardCategory extends ScanHistoryCategory {
  skipped: number
  errors: number
}

/** Accounting and recovery for one Quick or Full Clean, including registry-only runs. */
export class DashboardCleanRun {
  private readonly started = Date.now()
  private readonly categories: DashboardCategory[] = []
  private restorePointAttempted = false
  private cleanedFrom?: string
  private cleanedTo?: string

  constructor(private readonly prepareRestorePoint: () => Promise<void>) {}

  category(name: string, type?: string): DashboardCategory {
    const category = {
      name,
      type,
      itemsFound: 0,
      itemsCleaned: 0,
      spaceSaved: 0,
      skipped: 0,
      errors: 0
    }
    this.categories.push(category)
    return category
  }

  async mutate<T>(action: () => Promise<T>): Promise<T> {
    if (!this.restorePointAttempted) {
      this.restorePointAttempted = true
      await this.prepareRestorePoint()
    }
    return action()
  }

  async cleanFiles(
    category: DashboardCategory,
    ids: string[],
    clean: (ids: string[]) => Promise<CleanResult>
  ): Promise<void> {
    await this.mutate(async () => {
      this.cleanedFrom ??= new Date().toISOString()
      try {
        const { result, error } = await cleanInBatches(
          ids,
          clean,
          category.type === CleanerType.RecycleBin
        )
        category.itemsCleaned += result.filesDeleted
        category.spaceSaved += result.totalCleaned
        category.skipped += result.filesSkipped
        category.errors += result.errors.length + Number(error !== undefined)
      } finally {
        this.cleanedTo = new Date().toISOString()
      }
    })
  }

  history(): ScanHistoryEntry | null {
    const categories = this.categories.filter(
      (c) => c.itemsFound || c.itemsCleaned || c.spaceSaved || c.skipped || c.errors
    )
    if (!categories.length) return null
    const end = Date.now()
    return {
      id: String(end),
      type: 'cleaner',
      timestamp: new Date(end).toISOString(),
      duration: end - this.started,
      cleanedFrom: this.cleanedFrom,
      cleanedTo: this.cleanedTo,
      totalItemsFound: categories.reduce((sum, c) => sum + c.itemsFound, 0),
      totalItemsCleaned: categories.reduce((sum, c) => sum + c.itemsCleaned, 0),
      totalItemsSkipped: categories.reduce((sum, c) => sum + c.skipped, 0),
      totalSpaceSaved: categories.reduce((sum, c) => sum + c.spaceSaved, 0),
      errorCount: categories.reduce((sum, c) => sum + c.errors, 0),
      categories: categories.map(({ name, type, itemsFound, itemsCleaned, spaceSaved }) => ({
        name,
        type,
        itemsFound,
        itemsCleaned,
        spaceSaved
      }))
    }
  }
}
