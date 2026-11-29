import type { TFunction } from 'i18next'
import { toast } from 'sonner'

export async function prepareCleanerRestorePoint(enabled: boolean, t: TFunction): Promise<void> {
  if (!enabled || window.kudu.platform !== 'win32') return
  try {
    const result = await window.kudu.createRestorePoint(
      'Kudu clean \u2014 ' + new Date().toLocaleString()
    )
    if (result.success) toast.success(t('cleaner:toastRestorePointCreated'))
    else toast.warning(t('cleaner:toastRestorePointSkipped'), { description: result.error })
  } catch {
    toast.warning(t('cleaner:toastRestorePointSkipped'), {
      description: t('cleaner:toastRestorePointSkippedDescription')
    })
  }
}
