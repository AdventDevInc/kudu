import { afterEach, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { prepareCleanerRestorePoint } from './cleaner-restore-point'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn() } }))
const translate = ((key: string) => key) as TFunction
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each([
  ['win32', false],
  ['darwin', true],
  ['linux', true]
] as const)('skips restore points on %s with preference %s', async (platform, enabled) => {
  const createRestorePoint = vi.fn()
  vi.stubGlobal('window', { kudu: { platform, createRestorePoint } })
  await prepareCleanerRestorePoint(enabled, translate)
  expect(createRestorePoint).not.toHaveBeenCalled()
})
it('awaits the enabled Windows restore point and reports a best-effort failure', async () => {
  const createRestorePoint = vi.fn().mockRejectedValue(new Error('Unavailable'))
  vi.stubGlobal('window', { kudu: { platform: 'win32', createRestorePoint } })
  await prepareCleanerRestorePoint(true, translate)
  expect(createRestorePoint).toHaveBeenCalledOnce()
  expect(toast.warning).toHaveBeenCalledOnce()
})
