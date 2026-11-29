import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  createRestorePoint: false,
  history: vi.fn(),
  state: { setStatus: vi.fn(), setResults: vi.fn(), addResults: vi.fn(), setProgress: vi.fn() }
}))
vi.mock('@/stores/scan-store', () => ({ useScanStore: { getState: () => mocks.state } }))
vi.mock('@/stores/settings-store', () => ({
  useSettingsStore: {
    getState: () => ({
      settings: {
        cleaner: { createRestorePoint: mocks.createRestorePoint, protectRecycleBin: true }
      }
    })
  },
  refreshSettings: vi.fn()
}))
vi.mock('@/stores/history-store', () => ({
  useHistoryStore: { getState: () => ({ addEntry: mocks.history }) }
}))
vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }
}))
import { CLEANER_BATCH_SIZE, REGISTRY_FIX_BATCH_SIZE } from '@shared/cleaner-limits'
import { toast } from 'sonner'
import { runSchedule } from './useScheduledScan'
const payload = {
  scheduleId: 'one',
  runId: 'run-token',
  scheduleName: 'Test',
  tasks: ['cleaner:system'],
  autoApply: true
}
const result = (subcategory: string, id: string) => ({
  category: 'System',
  subcategory,
  itemCount: 1,
  totalSize: 10,
  items: [{ id, size: 10 }]
})
const api = {
  scheduleAuthorize: vi.fn(),
  createRestorePoint: vi.fn(),
  scheduleRunComplete: vi.fn(),
  notifyScheduledScanComplete: vi.fn(),
  systemScan: vi.fn(),
  systemClean: vi.fn(),
  registryScan: vi.fn(),
  registryFix: vi.fn(),
  recycleBinScan: vi.fn(),
  cveFetch: vi.fn()
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.createRestorePoint = false
  vi.stubGlobal('window', { kudu: api })
  api.scheduleAuthorize.mockReset().mockResolvedValue({ allowed: true, reason: null })
  api.systemScan.mockResolvedValue([result('Cache', 'one'), result('Logs', 'two')])
  api.systemClean.mockResolvedValue({ filesDeleted: 1, totalCleaned: 10, errors: [] })
  api.registryScan.mockResolvedValue([{ id: 'registry-id', selected: true }])
  api.registryFix.mockResolvedValue({ fixed: 1, failed: 0 })
})
afterEach(() => vi.unstubAllGlobals())
it('runs tasks in the saved order and restricts cleanup to fresh matching categories', async () => {
  await runSchedule({
    ...payload,
    tasks: ['registry', 'cleaner:system'],
    cleanerSubcategories: { 'cleaner:system': ['Logs'] }
  })
  expect(api.registryFix).toHaveBeenCalledBefore(api.systemScan)
  expect(api.systemClean).toHaveBeenCalledWith(['two'])
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'success', 'run-token')
})
it('defers a queued run if eligibility changes before execution', async () => {
  api.scheduleAuthorize.mockResolvedValue({ allowed: false, reason: 'power' })
  await runSchedule(payload)
  expect(api.systemScan).not.toHaveBeenCalled()
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'deferred', 'run-token')
})
it('rechecks immediately before mutation and records partial work without cleaning', async () => {
  api.scheduleAuthorize
    .mockResolvedValueOnce({ allowed: true })
    .mockResolvedValueOnce({ allowed: true })
    .mockResolvedValue({ allowed: false, reason: 'game-mode' })
  await runSchedule(payload)
  expect(api.systemScan).toHaveBeenCalledTimes(1)
  expect(api.systemClean).not.toHaveBeenCalled()
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'partial', 'run-token')
  expect(mocks.history).toHaveBeenCalledWith(
    expect.objectContaining({ totalItemsFound: 2, totalItemsCleaned: 0, errorCount: 1 })
  )
})
it('honors empty scope and the existing Recycle Bin protection', async () => {
  await runSchedule({
    ...payload,
    tasks: ['cleaner:system', 'cleaner:recycleBin'],
    cleanerSubcategories: { 'cleaner:system': [] }
  })
  expect(api.systemClean).not.toHaveBeenCalled()
  expect(api.recycleBinScan).not.toHaveBeenCalled()
})
it('never auto-applies cache resets or native maintenance', async () => {
  api.systemScan.mockResolvedValue([
    {
      ...result('Temp', 'plain'),
      itemCount: 3,
      items: [
        { id: 'plain', size: 10 },
        { id: 'prefetch', size: 10, cacheReset: true },
        { id: 'dism', size: 0, cleanupAction: 'windows-components' }
      ]
    }
  ])
  await runSchedule(payload)
  expect(api.systemClean).toHaveBeenCalledWith(['plain'])
})
it('skips cleanup when only opt-in items were found', async () => {
  api.systemScan.mockResolvedValue([
    { ...result('Prefetch', 'prefetch'), items: [{ id: 'prefetch', size: 10, cacheReset: true }] }
  ])
  await runSchedule(payload)
  expect(api.systemClean).not.toHaveBeenCalled()
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'success', 'run-token')
})
it('creates the restore point just before the first clean', async () => {
  mocks.createRestorePoint = true
  await runSchedule(payload)
  expect(api.createRestorePoint).toHaveBeenCalledTimes(1)
  expect(api.createRestorePoint).toHaveBeenCalledBefore(api.systemClean)
})
it('rechecks eligibility after the restore point and before cleaning', async () => {
  mocks.createRestorePoint = true
  let restorePointDone = false
  api.createRestorePoint.mockImplementation(async () => {
    restorePointDone = true
  })
  api.scheduleAuthorize.mockImplementation(async () =>
    restorePointDone ? { allowed: false, reason: 'power' } : { allowed: true, reason: null }
  )
  await runSchedule(payload)
  expect(api.createRestorePoint).toHaveBeenCalledTimes(1)
  expect(api.systemClean).not.toHaveBeenCalled()
})
it('skips the restore point when nothing will be cleaned', async () => {
  mocks.createRestorePoint = true
  api.systemScan.mockResolvedValue([
    { ...result('Prefetch', 'prefetch'), items: [{ id: 'prefetch', size: 10, cacheReset: true }] }
  ])
  await runSchedule(payload)
  expect(api.createRestorePoint).not.toHaveBeenCalled()
})
it('reports returned cleanup failures as partial instead of success', async () => {
  api.systemClean.mockResolvedValue({ filesDeleted: 0, totalCleaned: 0, errors: ['locked'] })
  await runSchedule(payload)
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'partial', 'run-token')
})
it('files history under the task that actually ran when a workflow stops early', async () => {
  api.scheduleAuthorize
    .mockResolvedValueOnce({ allowed: true })
    .mockResolvedValueOnce({ allowed: true })
    .mockResolvedValueOnce({ allowed: true })
    .mockResolvedValue({ allowed: false, reason: 'power' })
  await runSchedule({ ...payload, tasks: ['registry', 'cleaner:system'] })
  expect(api.registryFix).toHaveBeenCalledTimes(1)
  expect(api.systemScan).not.toHaveBeenCalled()
  expect(mocks.history).toHaveBeenCalledWith(expect.objectContaining({ type: 'registry' }))
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'partial', 'run-token')
})
it('files a vulnerability-only workflow under the CVE scan type', async () => {
  api.cveFetch.mockResolvedValue({ total: 3 })
  await runSchedule({ ...payload, tasks: ['cve-scan'], autoApply: false })
  expect(api.cveFetch).toHaveBeenCalledTimes(1)
  expect(mocks.history).toHaveBeenCalledWith(expect.objectContaining({ type: 'cve-scan' }))
})

it('never cleans Windows rollback even in an explicitly scoped automatic run', async () => {
  api.systemScan.mockResolvedValue([
    {
      ...result('Previous Windows Installation', 'old'),
      items: [{ id: 'old', size: 10, subcategory: 'Previous Windows Installation', selected: true }]
    }
  ])
  await runSchedule({
    ...payload,
    cleanerSubcategories: { 'cleaner:system': ['Previous Windows Installation'] }
  })
  expect(api.systemClean).not.toHaveBeenCalled()
})

it('stores scan-only inventory separately from cleanup and deletion history', async () => {
  await runSchedule({ ...payload, autoApply: false })
  expect(api.systemClean).not.toHaveBeenCalled()
  expect(mocks.history).toHaveBeenCalledWith(
    expect.objectContaining({
      totalItemsFound: 2,
      totalSpaceFound: 20,
      totalSpaceSaved: 0,
      totalItemsCleaned: 0,
      totalItemsSkipped: 0,
      cleanedFrom: undefined,
      cleanedTo: undefined,
      categories: [
        { name: 'System', itemsFound: 2, itemsCleaned: 0, spaceFound: 20, spaceSaved: 0 }
      ]
    })
  )
})

it('keeps one scheduled registry backup generation and reports excess selected fixes', async () => {
  const selected = Array.from({ length: 3 * REGISTRY_FIX_BATCH_SIZE + 1 }, (_, i) => ({
    id: String(i),
    selected: true
  }))
  api.registryScan.mockResolvedValue([
    { id: 'com', selected: false },
    { id: 'sysmain' },
    ...selected
  ])
  api.registryFix.mockImplementation(async (ids: string[]) => ({ fixed: ids.length, failed: 0 }))
  await runSchedule({ ...payload, tasks: ['registry', 'registry'] })
  expect(api.registryScan).toHaveBeenCalledTimes(1)
  expect(api.registryFix).toHaveBeenCalledTimes(1)
  expect(api.registryFix).toHaveBeenCalledWith(
    selected.slice(0, REGISTRY_FIX_BATCH_SIZE).map((e) => e.id)
  )
  expect(toast.warning).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ description: expect.stringContaining('registry fixes for a later scan') })
  )
  expect(api.scheduleRunComplete).toHaveBeenCalledWith('one', 'partial', 'run-token')
  expect(mocks.history).toHaveBeenCalledWith(
    expect.objectContaining({
      totalItemsFound: selected.length + 2,
      totalItemsCleaned: REGISTRY_FIX_BATCH_SIZE,
      totalItemsSkipped: selected.length + 2 - REGISTRY_FIX_BATCH_SIZE
    })
  )
})

it('leaves the registry untouched when all findings are unchecked', async () => {
  api.registryScan.mockResolvedValue([{ id: 'com', selected: false }])
  await runSchedule({ ...payload, tasks: ['registry'] })
  expect(api.registryFix).not.toHaveBeenCalled()
})

it.each(['success', 'condition', 'ipc'])(
  'retains completed file batches on %s',
  async (scenario) => {
    const count = CLEANER_BATCH_SIZE + 1
    const items = Array.from({ length: count }, (_, i) => ({
      id: String(i),
      size: 1,
      selected: true
    }))
    api.systemScan.mockResolvedValue([
      { ...result('Temp', 'one'), items, itemCount: count, totalSize: count }
    ])
    api.systemClean.mockImplementation(async (batch: string[]) => {
      if (scenario === 'condition')
        api.scheduleAuthorize.mockResolvedValue({ allowed: false, reason: 'power' })
      if (scenario === 'ipc' && batch.length === 1) throw new Error('IPC failed')
      return { filesDeleted: batch.length, totalCleaned: batch.length, filesSkipped: 0, errors: [] }
    })
    await runSchedule(payload)
    expect(api.systemClean.mock.calls.map(([ids]) => ids.length)).toEqual(
      scenario === 'condition' ? [CLEANER_BATCH_SIZE] : [CLEANER_BATCH_SIZE, 1]
    )
    const cleaned = scenario === 'success' ? count : CLEANER_BATCH_SIZE
    expect(mocks.history).toHaveBeenCalledWith(
      expect.objectContaining({
        totalItemsCleaned: cleaned,
        totalSpaceSaved: cleaned,
        totalItemsSkipped: count - cleaned,
        categories: [
          expect.objectContaining({
            itemsFound: count,
            itemsCleaned: cleaned,
            spaceSaved: cleaned,
            spaceFound: count
          })
        ]
      })
    )
    expect(api.scheduleRunComplete).toHaveBeenCalledWith(
      'one',
      scenario === 'success' ? 'success' : 'partial',
      'run-token'
    )
  }
)
