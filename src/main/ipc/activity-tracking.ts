import { ipcMain } from 'electron'
import { IPC } from '../../shared/channels'
import { trackActivity } from '../services/app-activity'

/**
 * Long-running scans and every mutation the renderer can start. While any of these is in
 * flight the app counts as busy, so an automatic app-update restart waits instead of killing
 * the task (#661). Short reads (lists, status, settings) stay out so they never delay it.
 */
export const BUSY_IPC_CHANNELS: ReadonlySet<string> = new Set<string>([
  IPC.SYSTEM_SCAN,
  IPC.SYSTEM_CLEAN,
  IPC.BROWSER_SCAN,
  IPC.BROWSER_CLEAN,
  IPC.CLEANER_PREPARE_CLEAN,
  IPC.APP_SCAN,
  IPC.APP_CLEAN,
  IPC.GAMING_SCAN,
  IPC.GAMING_CLEAN,
  IPC.DATABASE_SCAN,
  IPC.DATABASE_CLEAN,
  IPC.RECYCLE_BIN_SCAN,
  IPC.RECYCLE_BIN_CLEAN,
  IPC.UNINSTALL_LEFTOVERS_SCAN,
  IPC.UNINSTALL_LEFTOVERS_CLEAN,
  IPC.SHORTCUT_SCAN,
  IPC.SHORTCUT_CLEAN,
  IPC.ENVIRONMENT_SCAN,
  IPC.ENVIRONMENT_CLEAN,
  IPC.PRIVACY_TRACES_SCAN,
  IPC.PRIVACY_TRACES_CLEAN,
  IPC.CUSTOM_FOLDERS_SCAN,
  IPC.CUSTOM_FOLDERS_TRASH,
  IPC.NETWORK_SCAN,
  IPC.NETWORK_CLEAN,
  IPC.REGISTRY_SCAN,
  IPC.REGISTRY_FIX,
  IPC.CONTEXT_MENU_SCAN,
  IPC.DEBLOATER_SCAN,
  IPC.DEBLOATER_REMOVE,
  IPC.DUPLICATES_SCAN,
  IPC.DUPLICATES_DELETE,
  IPC.LARGE_FILES_SCAN,
  IPC.LARGE_FILES_DELETE,
  IPC.EMPTY_FOLDERS_SCAN,
  IPC.EMPTY_FOLDERS_DELETE,
  IPC.DISK_ANALYZE,
  IPC.DISK_REPAIR_SFC,
  IPC.DISK_REPAIR_DISM,
  IPC.DISK_REPAIR_CHKDSK,
  IPC.DISK_TRIM_RUN,
  IPC.MALWARE_SCAN,
  IPC.MALWARE_QUARANTINE,
  IPC.MALWARE_DELETE,
  IPC.MALWARE_RESTORE,
  IPC.PRIVACY_SCAN,
  IPC.PRIVACY_APPLY,
  IPC.DRIVER_SCAN,
  IPC.DRIVER_CLEAN,
  IPC.DRIVER_UPDATE_SCAN,
  IPC.DRIVER_UPDATE_INSTALL,
  IPC.SERVICE_SCAN,
  IPC.SERVICE_APPLY,
  IPC.UNINSTALLER_UNINSTALL,
  IPC.UNINSTALLER_FORCE_REMOVE,
  IPC.SHREDDER_SHRED,
  IPC.SOFTWARE_UPDATE_CHECK,
  IPC.SOFTWARE_UPDATE_RUN,
  IPC.DOWNLOADS_SCAN,
  IPC.DOWNLOADS_TRASH,
  IPC.APP_SPACE_SCAN,
  IPC.APP_SPACE_REVIEW,
  IPC.APP_PRIVACY_SCAN,
  IPC.CONTEXT_MENU_APPLY,
  IPC.FIREWALL_SCAN,
  IPC.FIREWALL_APPLY,
  IPC.RECOVERY_RESTORE,
  IPC.RECOVERY_REGISTRY_RESTORE,
  IPC.RECOVERY_REMOVE,
  IPC.PRIVACY_REVERT,
  IPC.CLEANER_CLOSE_APPS,
  IPC.STARTUP_TOGGLE,
  IPC.STARTUP_DELETE,
  IPC.RESTORE_POINT_CREATE,
  IPC.GAME_MODE_ACTIVATE,
  IPC.GAME_MODE_DEACTIVATE,
  IPC.MALWARE_YARA_UPDATE,
  IPC.DISK_FILE_TYPES
])

type Handler = Parameters<typeof ipcMain.handle>[1]

/**
 * Runs `register` with `ipcMain.handle` wrapped so handlers for `channels` are tracked as
 * app activity. Wiring it here keeps the guard at the IPC boundary instead of threading it
 * through every service; the original `ipcMain.handle` is restored afterwards.
 */
export function registerWithActivityTracking(
  register: () => void,
  channels: ReadonlySet<string> = BUSY_IPC_CHANNELS
): void {
  const original = ipcMain.handle
  ipcMain.handle = (channel: string, listener: Handler): void => {
    const handler: Handler = channels.has(channel)
      ? (event, ...args) => trackActivity(() => listener(event, ...args))
      : listener
    original.call(ipcMain, channel, handler)
  }
  try {
    register()
  } finally {
    ipcMain.handle = original
  }
}
