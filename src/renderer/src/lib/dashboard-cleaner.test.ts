import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScanResult } from '@shared/types'
import { DashboardCleanRun, dashboardCleanIds } from './dashboard-cleaner'

function result(subcategory: string, selected = true): ScanResult {
  return {
    category: 'system',
    subcategory,
    totalSize: 10,
    itemCount: 1,
    items: [
      {
        id: subcategory,
        category: 'system',
        subcategory,
        selected,
        path: 'C:/test/' + subcategory,
        size: 10,
        lastModified: 0
      }
    ]
  }
}

describe('dashboard one-click cleaning', () => {
  it('excludes rollback for fresh users even if a scanner marks it selected', () => {
    expect(
      dashboardCleanIds([result('Previous Windows Installation'), result('Temp')], new Set())
    ).toEqual(['Temp'])
  })

  it('honors default opt-outs and remembered exclusions while cleaning ordinary items', () => {
    expect(
      dashboardCleanIds(
        [
          result('Previous Windows Installation', false),
          result('Optional cache', false),
          result('Excluded'),
          result('Temp')
        ],
        new Set(['Excluded'])
      )
    ).toEqual(['Temp'])
  })
})

describe('Dashboard cleanup history and recovery', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits for one restore point and bounds the deletion log to file cleanup', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const prepare = vi.fn(async () => {
      vi.setSystemTime(2000)
    })
    const run = new DashboardCleanRun(prepare)
    const system = run.category('System', 'system')
    system.itemsFound = 5
    expect(prepare).not.toHaveBeenCalled()
    const clean = vi.fn(async () => {
      vi.setSystemTime(3000)
      return {
        filesDeleted: 3,
        filesSkipped: 2,
        totalCleaned: 90,
        errors: [{ path: 'locked', reason: 'busy' }],
        needsElevation: false
      }
    })
    await run.cleanFiles(system, ['a', 'b', 'c', 'd', 'e'], clean)
    await run.mutate(async () => {
      vi.setSystemTime(4000)
    })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(prepare).toHaveBeenCalledBefore(clean)
    expect(run.history()).toMatchObject({
      duration: 3000,
      totalItemsFound: 5,
      totalItemsCleaned: 3,
      totalItemsSkipped: 2,
      totalSpaceSaved: 90,
      errorCount: 1,
      cleanedFrom: new Date(2000).toISOString(),
      cleanedTo: new Date(3000).toISOString(),
      categories: [
        { name: 'System', type: 'system', itemsFound: 5, itemsCleaned: 3, spaceSaved: 90 }
      ]
    })
  })

  it('records a failed first batch even when no bytes were reclaimed', async () => {
    const run = new DashboardCleanRun(async () => {})
    const category = run.category('System', 'system')
    category.itemsFound = 1
    await run.cleanFiles(category, ['a'], vi.fn().mockRejectedValue(new Error('IPC failed')))
    expect(run.history()).toMatchObject({
      totalItemsFound: 1,
      totalItemsCleaned: 0,
      totalSpaceSaved: 0,
      errorCount: 1
    })
  })

  it('supports a registry-only first mutation and leaves an empty run untouched', async () => {
    const prepare = vi.fn().mockResolvedValue(undefined)
    const fix = vi.fn().mockResolvedValue(undefined)
    const run = new DashboardCleanRun(prepare)
    expect(run.history()).toBeNull()
    expect(prepare).not.toHaveBeenCalled()
    await run.mutate(fix)
    expect(prepare).toHaveBeenCalledBefore(fix)
    const registry = run.category('Registry')
    registry.itemsFound = registry.itemsCleaned = 1
    expect(run.history()).toMatchObject({
      cleanedFrom: undefined,
      cleanedTo: undefined,
      totalItemsCleaned: 1
    })
  })
})
