import type { ICloudServiceStatus, DeviceBackupScan, DeviceBackupRemoval } from '../shared/icloud-cleanup'
import type { MacAuditSummary, MacToolAction, MacToolReport, MacPathPlan } from '../shared/mac-tools'
import type { AppLaunchPolicy, WeekendAppLaunch } from '../shared/app-launch'
import type { DownloadsScanResult, DownloadsTrashResult } from '../shared/downloads-review'
import type {
  CustomFolder,
  CustomFolderScan,
  CustomFolderTrashResult
} from '../shared/custom-folders'
import type { AppPrivacyCapability, AppPrivacyReport } from '../shared/app-privacy'
import type { UninstallOptions } from '../shared/uninstall-policy'
import type {
  DiagnosticCapabilities,
  DiagnosticSession,
  DiagnosticSummary,
  DiagnosticPreview
} from '../shared/performance-diagnostics'
import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/channels'
import type {
  PlatformInfo,
  ScanItem,
  ScanResult,
  CleanResult,
  CleanerBlocker,
  ProgressData,
  DiskRepairProgress,
  DiskRepairResult,
  TrimDriveInfo,
  TrimRunResult,
  TrimProgress,
  RegistryEntry,
  StartupItem,
  StartupBootTrace,
  DiskNode,
  DriveInfo,
  KuduSettings,
  BloatwareApp,
  ScanHistoryEntry,
  DeletionLogPage,
  DeletionOrigin,
  NetworkItem,
  NetworkCleanResult,
  MalwareScanResult,
  MalwareScanProgress,
  MalwareActionResult,
  MalwareRestoreResult,
  PrivacyShieldState,
  PrivacyApplyResult,
  PrivacyScanProgress,
  RestorePointResult,
  DriverScanResult,
  DriverCleanResult,
  DriverScanProgress,
  DriverUpdateScanResult,
  DriverUpdateIgnoreResult,
  DriverUpdateInstallResult,
  DriverUpdateProgress,
  PerfSystemInfo,
  PerfSnapshot,
  PerfProcessList,
  PerfKillResult,
  DiskSmartInfo,
  UpdateStatus,
  ServiceScanResult,
  ServiceApplyResult,
  ServiceScanProgress,
  FirewallScanResult,
  FirewallApplyResult,
  FirewallScanProgress,
  FirewallAction,
  UninstallerListResult,
  UninstallProgress,
  UninstallResult,
  UpdateCheckResult,
  UpdateProgress,
  UpdateRequestItem,
  UpdateResult,
  FileTypeInfo,
  CloudActionEntry,
  ThreatSnapshot,
  DuplicateScanOptions,
  DuplicateScanResult,
  DuplicateScanProgress,
  DuplicateDeleteMode,
  DuplicateDeleteResult,
  ShredderEntry,
  ShredderProgress,
  ShredderResult,
  LargeFileScanOptions,
  LargeFileScanResult,
  LargeFileScanProgress,
  LargeFileDeleteMode,
  LargeFileDeleteResult,
  EmptyFolderScanOptions,
  EmptyFolderScanResult,
  EmptyFolderScanProgress,
  EmptyFolderDeleteResult,
  GameModeConfig,
  GameModeActivateResult,
  GameModeDeactivateResult,
  GameModeStatus,
  GameModeProgress,
  CvePageResult,
  StartupSafetyResult,
  BreachMonitorResult,
  BreachAcknowledgeResult,
  ContextMenuApplyProgress,
  ContextMenuApplyRequest,
  ContextMenuApplyResult,
  ContextMenuScanResult
} from '../shared/types'

const api = {
  platform: process.platform as PlatformInfo['platform'],
  customFoldersPick: (): Promise<string | null> => ipcRenderer.invoke(IPC.CUSTOM_FOLDERS_PICK),
  customFoldersList: (): Promise<CustomFolder[]> => ipcRenderer.invoke(IPC.CUSTOM_FOLDERS_LIST),
  customFoldersAdd: (name: string, path: string): Promise<CustomFolder[]> =>
    ipcRenderer.invoke(IPC.CUSTOM_FOLDERS_ADD, name, path),
  customFoldersRemove: (id: string): Promise<CustomFolder[]> =>
    ipcRenderer.invoke(IPC.CUSTOM_FOLDERS_REMOVE, id),
  customFoldersScan: (id: string): Promise<CustomFolderScan> =>
    ipcRenderer.invoke(IPC.CUSTOM_FOLDERS_SCAN, id),
  customFoldersTrash: (scanId: string, ids: string[]): Promise<CustomFolderTrashResult> =>
    ipcRenderer.invoke(IPC.CUSTOM_FOLDERS_TRASH, scanId, ids),
  storageHistoryList: (
    scopeId?: string,
    offset = 0
  ): Promise<{
    scopes: import('../shared/storage-history').StorageScope[]
    snapshots: import('../shared/storage-history').StorageSnapshotSummary[]
    total: number
    capture: { scopeId: string; startedAt: string } | null
    projection: ReturnType<typeof import('../shared/storage-history').projectStorageCapacity>
  }> => ipcRenderer.invoke(IPC.STORAGE_HISTORY_LIST, scopeId, offset),
  storageHistoryAdd: (): Promise<import('../shared/storage-history').StorageScope | null> =>
    ipcRenderer.invoke(IPC.STORAGE_HISTORY_ADD),
  storageHistoryConfigure: (
    id: string,
    settings: Pick<
      import('../shared/storage-history').StorageScope,
      'daily' | 'growthAlertBytes' | 'freeAlertPercent'
    >
  ): Promise<void> => ipcRenderer.invoke(IPC.STORAGE_HISTORY_CONFIGURE, id, settings),
  storageHistoryCapture: (id: string): Promise<string> =>
    ipcRenderer.invoke(IPC.STORAGE_HISTORY_CAPTURE, id),
  storageHistoryCancel: (): Promise<void> => ipcRenderer.invoke(IPC.STORAGE_HISTORY_CANCEL),
  storageHistoryDelete: (id: string, scope = false): Promise<void> =>
    ipcRenderer.invoke(IPC.STORAGE_HISTORY_DELETE, id, scope),
  storageHistoryCompare: (
    before: string,
    after: string,
    offset = 0
  ): Promise<import('../shared/storage-history').StorageComparison & { total: number }> =>
    ipcRenderer.invoke(IPC.STORAGE_HISTORY_COMPARE, before, after, offset),
  storageHistoryExport: (id: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.STORAGE_HISTORY_EXPORT, id),
  storageHistoryOpen: (id: string, path: string): Promise<void> =>
    ipcRenderer.invoke(IPC.STORAGE_HISTORY_OPEN, id, path),
  recoveryList: (
    offset = 0
  ): Promise<{
    entries: import('../shared/recovery').RecoveryEntry[]
    /** IDs of sealed records on this page that could not be decrypted or validated */
    unreadable: string[]
    total: number
    backups: Array<{ name: string; size: number; modifiedAt: string }>
    gameMode: import('../shared/types').GameModeStatus | null
  }> => ipcRenderer.invoke(IPC.RECOVERY_LIST, offset),
  recoveryRemove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.RECOVERY_REMOVE, id),
  recoveryRestore: (id: string): Promise<import('../shared/recovery').RecoveryEntry> =>
    ipcRenderer.invoke(IPC.RECOVERY_RESTORE, id),
  recoveryOpenBackups: (): Promise<void> => ipcRenderer.invoke(IPC.RECOVERY_OPEN_BACKUPS),
  recoveryExport: (): Promise<boolean> => ipcRenderer.invoke(IPC.RECOVERY_EXPORT),
  recoveryRegistryBackups: (): Promise<import('../shared/recovery').RegistryBackup[]> =>
    ipcRenderer.invoke(IPC.RECOVERY_REGISTRY_BACKUPS),
  recoveryRegistryRestore: (
    name: string
  ): Promise<import('../shared/recovery').RegistryRestoreResult> =>
    ipcRenderer.invoke(IPC.RECOVERY_REGISTRY_RESTORE, name),
  recoveryShowBackup: (name: string): Promise<void> =>
    ipcRenderer.invoke(IPC.RECOVERY_SHOW_BACKUP, name),
  cleanupReceiptDetails: (
    id: string,
    page: number
  ): Promise<{ items: import('../shared/cleanup-receipts').CleanupReceiptItem[]; total: number }> =>
    ipcRenderer.invoke(IPC.RECEIPTS_GET, id, page),
  cleanupReceipts: (): Promise<
    Array<import('../shared/cleanup-receipts').CleanupReceipt & { retryable: number }>
  > => ipcRenderer.invoke(IPC.RECEIPTS_LIST),
  cleanupReceiptRetry: (id: string): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.RECEIPTS_RETRY, id),
  cleanupReceiptExport: (id: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.RECEIPTS_EXPORT, id),
  cleanupReceiptsClear: (): Promise<void> => ipcRenderer.invoke(IPC.RECEIPTS_CLEAR),
  // Platform
  platformInfo: (): Promise<PlatformInfo> => ipcRenderer.invoke(IPC.PLATFORM_INFO),

  // Window controls
  windowMinimize: () => ipcRenderer.send(IPC.WINDOW_MINIMIZE),
  windowMaximize: () => ipcRenderer.send(IPC.WINDOW_MAXIMIZE),
  windowClose: () => ipcRenderer.send(IPC.WINDOW_CLOSE),
  windowSetChromeTheme: (theme: 'light' | 'dark') =>
    ipcRenderer.send(IPC.WINDOW_SET_CHROME_THEME, theme),

  // System cleaner
  appSpaceScan: (): Promise<import('../shared/types').AppSpaceReport> =>
    ipcRenderer.invoke(IPC.APP_SPACE_SCAN),
  appSpaceRetain: (reviewToken: string, retainedToken: string | null): Promise<void> =>
    ipcRenderer.invoke(IPC.APP_SPACE_RETAIN, reviewToken, retainedToken),
  appSpaceReview: (
    ids: string[],
    currentToken: string | null
  ): Promise<import('../shared/types').AppSpaceReview> =>
    ipcRenderer.invoke(IPC.APP_SPACE_REVIEW, ids, currentToken),
  systemScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.SYSTEM_SCAN),
  systemClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.SYSTEM_CLEAN, itemIds),

  // Browser cleaner
  browserScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.BROWSER_SCAN),
  browserClean: (itemIds: string[], browsersPrepared = false): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.BROWSER_CLEAN, itemIds, browsersPrepared),

  // App cleaner
  appScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.APP_SCAN),
  appClean: (itemIds: string[]): Promise<CleanResult> => ipcRenderer.invoke(IPC.APP_CLEAN, itemIds),

  // Gaming cleaner
  gamingScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.GAMING_SCAN),
  gamingClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.GAMING_CLEAN, itemIds),

  // Database optimizer
  databaseScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.DATABASE_SCAN),
  databaseClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.DATABASE_CLEAN, itemIds),

  // Uninstall leftovers
  uninstallLeftoversScan: (): Promise<ScanResult[]> =>
    ipcRenderer.invoke(IPC.UNINSTALL_LEFTOVERS_SCAN),
  uninstallLeftoversClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.UNINSTALL_LEFTOVERS_CLEAN, itemIds),

  // Recycle bin
  recycleBinScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.RECYCLE_BIN_SCAN),
  recycleBinClean: (): Promise<CleanResult> => ipcRenderer.invoke(IPC.RECYCLE_BIN_CLEAN),

  // Shortcut cleaner
  shortcutScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.SHORTCUT_SCAN),
  shortcutClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.SHORTCUT_CLEAN, itemIds),

  // Cleaner: open location
  cleanerOpenLocation: (filePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEANER_OPEN_LOCATION, filePath),
  cleanerCloseApps: (pids: number[]): Promise<void> =>
    ipcRenderer.invoke(IPC.CLEANER_CLOSE_APPS, pids),
  cleanerBlockers: (itemIds: string[]): Promise<CleanerBlocker[]> =>
    ipcRenderer.invoke(IPC.CLEANER_BLOCKERS, itemIds),
  runningBrowsers: (): Promise<string[]> => ipcRenderer.invoke(IPC.BROWSER_RUNNING),
  cleanerPrepareClean: (selected?: string[]): Promise<boolean> =>
    ipcRenderer.invoke(IPC.CLEANER_PREPARE_CLEAN, selected),

  // Environment cleaner
  environmentScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.ENVIRONMENT_SCAN),
  environmentClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.ENVIRONMENT_CLEAN, itemIds),

  // Privacy traces (opt-in only)
  privacyTracesScan: (): Promise<ScanResult[]> => ipcRenderer.invoke(IPC.PRIVACY_TRACES_SCAN),
  privacyTracesClean: (itemIds: string[]): Promise<CleanResult> =>
    ipcRenderer.invoke(IPC.PRIVACY_TRACES_CLEAN, itemIds),

  // Registry
  registryScan: (): Promise<RegistryEntry[]> => ipcRenderer.invoke(IPC.REGISTRY_SCAN),
  registryFix: (
    entryIds: string[]
  ): Promise<{ fixed: number; failed: number; failures: { issue: string; reason: string }[] }> =>
    ipcRenderer.invoke(IPC.REGISTRY_FIX, entryIds),
  registryScanCancel: (): Promise<void> => ipcRenderer.invoke(IPC.REGISTRY_SCAN_CANCEL),
  registryFixCancel: (): Promise<void> => ipcRenderer.invoke(IPC.REGISTRY_FIX_CANCEL),
  registrySetTweakIgnored: (signatures: string[], ignored: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.REGISTRY_SET_TWEAK_IGNORED, signatures, ignored),

  // Context Menu Cleaner
  contextMenuScan: (): Promise<ContextMenuScanResult> => ipcRenderer.invoke(IPC.CONTEXT_MENU_SCAN),
  contextMenuScanCancel: (): Promise<void> => ipcRenderer.invoke(IPC.CONTEXT_MENU_SCAN_CANCEL),
  contextMenuApply: (requests: ContextMenuApplyRequest[]): Promise<ContextMenuApplyResult> =>
    ipcRenderer.invoke(IPC.CONTEXT_MENU_APPLY, requests),
  onContextMenuApplyProgress: (callback: (data: ContextMenuApplyProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: ContextMenuApplyProgress) =>
      callback(data)
    ipcRenderer.on(IPC.CONTEXT_MENU_APPLY_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.CONTEXT_MENU_APPLY_PROGRESS, handler)
    }
  },

  // Debloater
  debloaterScan: (): Promise<BloatwareApp[]> => ipcRenderer.invoke(IPC.DEBLOATER_SCAN),
  debloaterRemove: (packageNames: string[]): Promise<{ removed: number; failed: number }> =>
    ipcRenderer.invoke(IPC.DEBLOATER_REMOVE, packageNames),
  onDebloaterRemoveProgress: (
    callback: (data: {
      current: number
      total: number
      currentApp: string
      status: 'removing' | 'done' | 'failed'
    }) => void
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      data: {
        current: number
        total: number
        currentApp: string
        status: 'removing' | 'done' | 'failed'
      }
    ) => callback(data)
    ipcRenderer.on(IPC.DEBLOATER_REMOVE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.DEBLOATER_REMOVE_PROGRESS, handler)
    }
  },

  icloudServices: (): Promise<ICloudServiceStatus[]> => ipcRenderer.invoke(IPC.ICLOUD_SERVICES),
  icloudOpen: (target: 'settings' | 'drive' | 'backups' | 'trash' | 'app' | 'guide' | 'recovery', id?: string): Promise<void> => ipcRenderer.invoke(IPC.ICLOUD_OPEN, target, id),
  deviceBackupsScan: (): Promise<DeviceBackupScan> => ipcRenderer.invoke(IPC.DEVICE_BACKUPS_SCAN),
  deviceBackupsRemove: (scanId: string, ids: string[], confirmation: string, devicesDisconnected: boolean): Promise<DeviceBackupRemoval> => ipcRenderer.invoke(IPC.DEVICE_BACKUPS_REMOVE, scanId, ids, confirmation, devicesDisconnected),
  macToolsRead: (tool: string): Promise<MacToolReport> => ipcRenderer.invoke(IPC.MAC_TOOLS_READ, tool),
  macToolsApply: (action: MacToolAction): Promise<void> => ipcRenderer.invoke(IPC.MAC_TOOLS_APPLY, action),
  macPathRead: (file: string): Promise<MacPathPlan> => ipcRenderer.invoke(IPC.MAC_PATH_READ, file),
  macPathApply: (input: { file: string; hash: string; orders: number[][] }): Promise<MacPathPlan> => ipcRenderer.invoke(IPC.MAC_PATH_APPLY, input),
  macPathRestore: (file: string): Promise<MacPathPlan> => ipcRenderer.invoke(IPC.MAC_PATH_RESTORE, file),
  macAuditCreate: (language: string): Promise<MacAuditSummary> => ipcRenderer.invoke(IPC.MAC_AUDIT_CREATE, language),
  macAuditExport: (id: string): Promise<string | null> => ipcRenderer.invoke(IPC.MAC_AUDIT_EXPORT, id),
  weekendAppsList: (): Promise<WeekendAppLaunch[]> => ipcRenderer.invoke(IPC.WEEKEND_APPS_LIST),
  weekendAppsAdd: (policy: AppLaunchPolicy): Promise<boolean> => ipcRenderer.invoke(IPC.WEEKEND_APPS_ADD, policy),
  weekendAppsUpdate: (id: string, policy: AppLaunchPolicy): Promise<void> => ipcRenderer.invoke(IPC.WEEKEND_APPS_UPDATE, id, policy),
  weekendAppsRemove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.WEEKEND_APPS_REMOVE, id),

  // Startup manager
  startupList: (): Promise<StartupItem[]> => ipcRenderer.invoke(IPC.STARTUP_LIST),
  startupToggle: (
    name: string,
    location: string,
    command: string,
    source: string,
    enabled: boolean
  ): Promise<boolean> =>
    ipcRenderer.invoke(IPC.STARTUP_TOGGLE, name, location, command, source, enabled),
  startupDelete: (name: string, location: string, source: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.STARTUP_DELETE, name, location, source),
  startupBootTrace: (): Promise<StartupBootTrace> => ipcRenderer.invoke(IPC.STARTUP_BOOT_TRACE),
  startupSafetyFetch: (): Promise<StartupSafetyResult> =>
    ipcRenderer.invoke(IPC.STARTUP_SAFETY_FETCH),
  onStartupSafetyUpdated: (callback: (data: StartupSafetyResult) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: StartupSafetyResult) => callback(data)
    ipcRenderer.on(IPC.STARTUP_SAFETY_UPDATED, handler)
    return () => {
      ipcRenderer.removeListener(IPC.STARTUP_SAFETY_UPDATED, handler)
    }
  },

  // Network cleanup
  networkScan: (): Promise<NetworkItem[]> => ipcRenderer.invoke(IPC.NETWORK_SCAN),
  networkClean: (itemIds: string[]): Promise<NetworkCleanResult> =>
    ipcRenderer.invoke(IPC.NETWORK_CLEAN, itemIds),

  // Disk analyzer
  diskAnalyze: (driveLetter: string): Promise<DiskNode> =>
    ipcRenderer.invoke(IPC.DISK_ANALYZE, driveLetter),
  diskDrives: (): Promise<DriveInfo[]> => ipcRenderer.invoke(IPC.DISK_DRIVES),
  diskFileTypes: (driveLetter: string): Promise<FileTypeInfo[]> =>
    ipcRenderer.invoke(IPC.DISK_FILE_TYPES, driveLetter),

  // Disk repair
  diskRepairSfc: (drive: string): Promise<DiskRepairResult> =>
    ipcRenderer.invoke(IPC.DISK_REPAIR_SFC, drive),
  diskRepairDism: (): Promise<DiskRepairResult> => ipcRenderer.invoke(IPC.DISK_REPAIR_DISM),
  diskRepairChkdsk: (drive: string): Promise<DiskRepairResult> =>
    ipcRenderer.invoke(IPC.DISK_REPAIR_CHKDSK, drive),
  onDiskRepairProgress: (callback: (data: DiskRepairProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DiskRepairProgress) => callback(data)
    ipcRenderer.on(IPC.DISK_REPAIR_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.DISK_REPAIR_PROGRESS, handler)
    }
  },

  // Disk maintenance (SSD TRIM)
  diskTrimList: (): Promise<TrimDriveInfo[]> => ipcRenderer.invoke(IPC.DISK_TRIM_LIST),
  diskTrimRun: (driveIds: string[]): Promise<TrimRunResult[]> =>
    ipcRenderer.invoke(IPC.DISK_TRIM_RUN, driveIds),
  onDiskTrimProgress: (callback: (data: TrimProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: TrimProgress) => callback(data)
    ipcRenderer.on(IPC.DISK_TRIM_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.DISK_TRIM_PROGRESS, handler)
    }
  },

  // Onboarding
  onboardingGet: (): Promise<boolean> => ipcRenderer.invoke(IPC.ONBOARDING_GET),
  onboardingSet: (value: boolean): Promise<void> => ipcRenderer.invoke(IPC.ONBOARDING_SET, value),

  // Settings
  settingsGet: (): Promise<KuduSettings> => ipcRenderer.invoke(IPC.SETTINGS_GET),
  settingsSet: (settings: Partial<KuduSettings>): Promise<void> =>
    ipcRenderer.invoke(IPC.SETTINGS_SET, settings),
  settingsSelectBackupDir: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC.SETTINGS_SELECT_BACKUP_DIR),
  settingsOpenBackupDir: (): Promise<string> => ipcRenderer.invoke(IPC.SETTINGS_OPEN_BACKUP_DIR),

  // Elevation
  elevationCheck: (): Promise<boolean> => ipcRenderer.invoke(IPC.ELEVATION_CHECK),
  elevationRelaunch: (): Promise<void> => ipcRenderer.invoke(IPC.ELEVATION_RELAUNCH),

  // System Restore Point
  createRestorePoint: (description: string): Promise<RestorePointResult> =>
    ipcRenderer.invoke(IPC.RESTORE_POINT_CREATE, description),

  // Scheduled scans (legacy)
  scheduleNextScan: (): Promise<string | null> => ipcRenderer.invoke(IPC.SCHEDULE_NEXT_SCAN),
  applyStartup: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.SETTINGS_APPLY_STARTUP, enabled),
  applyTray: (enabled: boolean) => ipcRenderer.send(IPC.SETTINGS_APPLY_TRAY, enabled),
  onScheduledScanTrigger: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on(IPC.SCHEDULE_SCAN_TRIGGER, handler)
    return () => {
      ipcRenderer.removeListener(IPC.SCHEDULE_SCAN_TRIGGER, handler)
    }
  },
  notifyScheduledScanComplete: (totalSize: number, itemCount: number) =>
    ipcRenderer.send(IPC.SCHEDULE_SCAN_COMPLETE, totalSize, itemCount),

  // Multi-schedule
  onScheduleRunTrigger: (
    callback: (data: {
      runId: string
      cleanerSubcategories?: import('../shared/types').ScheduleEntry['cleanerSubcategories']
      scheduleId: string
      scheduleName: string
      tasks: string[]
      autoApply: boolean
    }) => void
  ) => {
    const handler = (_event: any, data: any) => callback(data)
    ipcRenderer.on(IPC.SCHEDULE_RUN_TRIGGER, handler)
    return () => {
      ipcRenderer.removeListener(IPC.SCHEDULE_RUN_TRIGGER, handler)
    }
  },
  scheduleRuntime: (): Promise<import('../shared/schedule-policy').ScheduleRuntime[]> =>
    ipcRenderer.invoke(IPC.SCHEDULE_RUNTIME),
  scheduleRunNow: (
    id: string
  ): Promise<import('../shared/schedule-policy').ScheduleRuntime | undefined> =>
    ipcRenderer.invoke(IPC.SCHEDULE_RUN_NOW, id),
  scheduleAuthorize: (
    id: string,
    runId: string
  ): Promise<{
    allowed: boolean
    reason: import('../shared/schedule-policy').ScheduleWaitingReason | null
  }> => ipcRenderer.invoke(IPC.SCHEDULE_AUTHORIZE, id, runId),
  scheduleRunAck: (scheduleId: string, runId: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.SCHEDULE_RUN_ACK, scheduleId, runId),
  scheduleRunComplete: (scheduleId: string, status: string, runId: string) =>
    ipcRenderer.invoke(IPC.SCHEDULE_RUN_COMPLETE, scheduleId, status, runId),

  // Scan history
  historyGet: (): Promise<ScanHistoryEntry[]> => ipcRenderer.invoke(IPC.HISTORY_GET),
  historyAdd: (entry: ScanHistoryEntry): Promise<void> =>
    ipcRenderer.invoke(IPC.HISTORY_ADD, entry),
  historyClear: (): Promise<void> => ipcRenderer.invoke(IPC.HISTORY_CLEAR),

  // Deletion log — individual paths removed by past cleans
  deletionLogQuery: (query: {
    from?: string
    to?: string
    origin?: DeletionOrigin
    offset?: number
    limit?: number
  }): Promise<DeletionLogPage> => ipcRenderer.invoke(IPC.DELETION_LOG_QUERY, query),
  deletionLogExport: (query: {
    from?: string
    to?: string
    origin?: DeletionOrigin
  }): Promise<string | null> => ipcRenderer.invoke(IPC.DELETION_LOG_EXPORT, query),
  deletionLogReveal: (): Promise<string> => ipcRenderer.invoke(IPC.DELETION_LOG_REVEAL),
  deletionLogClear: (): Promise<void> => ipcRenderer.invoke(IPC.DELETION_LOG_CLEAR),

  // Cloud action history
  cloudHistoryGet: (): Promise<CloudActionEntry[]> => ipcRenderer.invoke(IPC.CLOUD_HISTORY_GET),
  cloudHistoryClear: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUD_HISTORY_CLEAR),

  // History push events
  onHistoryChanged: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on(IPC.HISTORY_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IPC.HISTORY_CHANGED, handler)
    }
  },
  onCloudHistoryChanged: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on(IPC.CLOUD_HISTORY_CHANGED, handler)
    return () => {
      ipcRenderer.removeListener(IPC.CLOUD_HISTORY_CHANGED, handler)
    }
  },

  // Privacy Shield
  appPrivacyScan: (): Promise<AppPrivacyReport> => ipcRenderer.invoke(IPC.APP_PRIVACY_SCAN),
  appPrivacyOpenSettings: (capability: AppPrivacyCapability): Promise<void> =>
    ipcRenderer.invoke(IPC.APP_PRIVACY_SETTINGS, capability),
  privacyScan: (): Promise<PrivacyShieldState> => ipcRenderer.invoke(IPC.PRIVACY_SCAN),
  privacyApply: (ids: string[]): Promise<PrivacyApplyResult> =>
    ipcRenderer.invoke(IPC.PRIVACY_APPLY, ids),
  privacyRevert: (ids: string[]): Promise<PrivacyApplyResult> =>
    ipcRenderer.invoke(IPC.PRIVACY_REVERT, ids),
  onPrivacyProgress: (callback: (data: PrivacyScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: PrivacyScanProgress) => callback(data)
    ipcRenderer.on(IPC.PRIVACY_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.PRIVACY_PROGRESS, handler)
    }
  },

  // Malware scanner
  malwareScan: (): Promise<MalwareScanResult> => ipcRenderer.invoke(IPC.MALWARE_SCAN),
  malwareQuarantine: (
    paths: string[],
    meta?: import('../shared/types').QuarantineMeta[]
  ): Promise<MalwareActionResult> => ipcRenderer.invoke(IPC.MALWARE_QUARANTINE, paths, meta),
  malwareDelete: (paths: string[]): Promise<MalwareActionResult> =>
    ipcRenderer.invoke(IPC.MALWARE_DELETE, paths),
  malwareRestore: (quarantinedPath: string, originalPath: string): Promise<MalwareRestoreResult> =>
    ipcRenderer.invoke(IPC.MALWARE_RESTORE, quarantinedPath, originalPath),
  malwareQuarantineList: (): Promise<import('../shared/types').QuarantinedItem[]> =>
    ipcRenderer.invoke(IPC.MALWARE_QUARANTINE_LIST),
  malwareIgnore: (
    path: string,
    meta?: import('../shared/types').QuarantineMeta
  ): Promise<import('../shared/types').MalwareAllowlistEntry | null> =>
    ipcRenderer.invoke(IPC.MALWARE_IGNORE, path, meta),
  malwareAllowlistList: (): Promise<import('../shared/types').MalwareAllowlistEntry[]> =>
    ipcRenderer.invoke(IPC.MALWARE_ALLOWLIST_LIST),
  malwareAllowlistRemove: (sha256: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.MALWARE_ALLOWLIST_REMOVE, sha256),
  onMalwareProgress: (callback: (data: MalwareScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: MalwareScanProgress) => callback(data)
    ipcRenderer.on(IPC.MALWARE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.MALWARE_PROGRESS, handler)
    }
  },
  malwareYaraInfo: (): Promise<import('../shared/types').YaraRulesInfo> =>
    ipcRenderer.invoke(IPC.MALWARE_YARA_INFO),
  malwareYaraUpdate: (): Promise<{
    success: boolean
    error?: string
    stats?: { rulesCount: number; version: string }
  }> => ipcRenderer.invoke(IPC.MALWARE_YARA_UPDATE),
  malwareScanCoverage: (): Promise<import('../shared/types').MalwareScanCoverage> =>
    ipcRenderer.invoke(IPC.MALWARE_SCAN_COVERAGE),
  onYaraCompileProgress: (callback: (data: { loaded: number; total: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { loaded: number; total: number }) =>
      callback(data)
    ipcRenderer.on(IPC.MALWARE_YARA_COMPILE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.MALWARE_YARA_COMPILE_PROGRESS, handler)
    }
  },

  // Driver Manager
  driverScan: (): Promise<DriverScanResult> => ipcRenderer.invoke(IPC.DRIVER_SCAN),
  driverClean: (publishedNames: string[]): Promise<DriverCleanResult> =>
    ipcRenderer.invoke(IPC.DRIVER_CLEAN, publishedNames),
  onDriverProgress: (callback: (data: DriverScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DriverScanProgress) => callback(data)
    ipcRenderer.on(IPC.DRIVER_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.DRIVER_PROGRESS, handler)
    }
  },

  // Driver Updates
  driverUpdateScan: (): Promise<DriverUpdateScanResult> =>
    ipcRenderer.invoke(IPC.DRIVER_UPDATE_SCAN),
  driverUpdateInstall: (updateIds: string[]): Promise<DriverUpdateInstallResult> =>
    ipcRenderer.invoke(IPC.DRIVER_UPDATE_INSTALL, updateIds),
  driverUpdateIgnore: (updateId: string, ignored: boolean): Promise<DriverUpdateIgnoreResult> =>
    ipcRenderer.invoke(IPC.DRIVER_UPDATE_IGNORE, updateId, ignored),
  onDriverUpdateProgress: (callback: (data: DriverUpdateProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DriverUpdateProgress) =>
      callback(data)
    ipcRenderer.on(IPC.DRIVER_UPDATE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.DRIVER_UPDATE_PROGRESS, handler)
    }
  },

  // Performance Monitor
  perfQuickStats: (): Promise<import('../shared/types').PerfQuickStats> =>
    ipcRenderer.invoke(IPC.PERF_QUICK_STATS),
  perfGetSystemInfo: (): Promise<PerfSystemInfo> => ipcRenderer.invoke(IPC.PERF_GET_SYSTEM_INFO),
  perfStartMonitoring: (): Promise<void> => ipcRenderer.invoke(IPC.PERF_START_MONITORING),
  perfStopMonitoring: (): Promise<void> => ipcRenderer.invoke(IPC.PERF_STOP_MONITORING),
  perfKillProcess: (pid: number, birthToken: string): Promise<PerfKillResult> =>
    ipcRenderer.invoke(IPC.PERF_KILL_PROCESS, pid, birthToken),
  perfGetDiskHealth: (): Promise<DiskSmartInfo[]> => ipcRenderer.invoke(IPC.PERF_DISK_HEALTH),
  onPerfSnapshot: (callback: (data: PerfSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: PerfSnapshot) => callback(data)
    ipcRenderer.on(IPC.PERF_SNAPSHOT, handler)
    return () => {
      ipcRenderer.removeListener(IPC.PERF_SNAPSHOT, handler)
    }
  },
  onPerfProcessList: (callback: (data: PerfProcessList) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: PerfProcessList) => callback(data)
    ipcRenderer.on(IPC.PERF_PROCESS_LIST, handler)
    return () => {
      ipcRenderer.removeListener(IPC.PERF_PROCESS_LIST, handler)
    }
  },

  // Auto-updater
  updaterCheck: (): Promise<void> => ipcRenderer.invoke(IPC.UPDATER_CHECK),
  updaterDownload: (): Promise<void> => ipcRenderer.invoke(IPC.UPDATER_DOWNLOAD),
  updaterInstall: (): Promise<void> => ipcRenderer.invoke(IPC.UPDATER_INSTALL),
  updaterGetStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke(IPC.UPDATER_GET_STATUS),
  onUpdaterStatus: (callback: (data: UpdateStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: UpdateStatus) => callback(data)
    ipcRenderer.on(IPC.UPDATER_STATUS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.UPDATER_STATUS, handler)
    }
  },

  // Service Manager
  serviceScan: (): Promise<ServiceScanResult> => ipcRenderer.invoke(IPC.SERVICE_SCAN),
  serviceApply: (
    changes: { name: string; targetStartType: string }[],
    force?: boolean
  ): Promise<ServiceApplyResult> => ipcRenderer.invoke(IPC.SERVICE_APPLY, changes, force),
  onServiceProgress: (callback: (data: ServiceScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: ServiceScanProgress) => callback(data)
    ipcRenderer.on(IPC.SERVICE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.SERVICE_PROGRESS, handler)
    }
  },

  // Firewall Audit (Windows-only)
  firewallScan: (): Promise<FirewallScanResult> => ipcRenderer.invoke(IPC.FIREWALL_SCAN),
  firewallApply: (
    changes: { name: string; action: FirewallAction }[]
  ): Promise<FirewallApplyResult> => ipcRenderer.invoke(IPC.FIREWALL_APPLY, changes),
  onFirewallProgress: (callback: (data: FirewallScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: FirewallScanProgress) =>
      callback(data)
    ipcRenderer.on(IPC.FIREWALL_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.FIREWALL_PROGRESS, handler)
    }
  },

  // Program Uninstaller
  uninstallerList: (): Promise<UninstallerListResult> => ipcRenderer.invoke(IPC.UNINSTALLER_LIST),
  uninstallerUninstall: (programId: string, options?: UninstallOptions): Promise<UninstallResult> =>
    ipcRenderer.invoke(IPC.UNINSTALLER_UNINSTALL, programId, options),
  uninstallerForceRemove: (
    programId: string,
    options?: UninstallOptions
  ): Promise<UninstallResult> =>
    ipcRenderer.invoke(IPC.UNINSTALLER_FORCE_REMOVE, programId, options),
  onUninstallerProgress: (callback: (data: UninstallProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: UninstallProgress) => callback(data)
    ipcRenderer.on(IPC.UNINSTALLER_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.UNINSTALLER_PROGRESS, handler)
    }
  },
  programSafetyFetch: (): Promise<StartupSafetyResult> =>
    ipcRenderer.invoke(IPC.PROGRAM_SAFETY_FETCH),
  onProgramSafetyUpdated: (callback: (data: StartupSafetyResult) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: StartupSafetyResult) => callback(data)
    ipcRenderer.on(IPC.PROGRAM_SAFETY_UPDATED, handler)
    return () => {
      ipcRenderer.removeListener(IPC.PROGRAM_SAFETY_UPDATED, handler)
    }
  },

  // Software Updater
  softwareUpdateCheck: (): Promise<UpdateCheckResult> =>
    ipcRenderer.invoke(IPC.SOFTWARE_UPDATE_CHECK),
  softwareUpdateRun: (items: UpdateRequestItem[]): Promise<UpdateResult> =>
    ipcRenderer.invoke(IPC.SOFTWARE_UPDATE_RUN, items),
  onSoftwareUpdateProgress: (callback: (data: UpdateProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: UpdateProgress) => callback(data)
    ipcRenderer.on(IPC.SOFTWARE_UPDATE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.SOFTWARE_UPDATE_PROGRESS, handler)
    }
  },

  // Cloud Agent
  cloudLink: (apiKey: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.CLOUD_LINK, apiKey),
  cloudUnlink: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUD_UNLINK),
  cloudReconnect: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUD_RECONNECT),
  cloudGetStatus: (): Promise<{
    status: string
    maskedApiKey: string | null
    deviceId: string | null
    linkedAt: string | null
    lastTelemetryAt: string | null
    lastHealthReportAt: string | null
    lastCommandAt: string | null
    error: string | null
    threatBlacklist: {
      version: string
      updatedAt: string
      domains: number
      ips: number
      cidrs: number
    } | null
  }> => ipcRenderer.invoke(IPC.CLOUD_GET_STATUS),

  // Duplicate Finder
  duplicatesSelectDir: (): Promise<string | null> => ipcRenderer.invoke(IPC.DUPLICATES_SELECT_DIR),
  duplicatesScan: (options: DuplicateScanOptions): Promise<DuplicateScanResult> =>
    ipcRenderer.invoke(IPC.DUPLICATES_SCAN, options),
  duplicatesCancel: (): Promise<void> => ipcRenderer.invoke(IPC.DUPLICATES_CANCEL),
  duplicatesDelete: (paths: string[], mode: DuplicateDeleteMode): Promise<DuplicateDeleteResult> =>
    ipcRenderer.invoke(IPC.DUPLICATES_DELETE, paths, mode),
  duplicatesOpenLocation: (filePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DUPLICATES_OPEN_LOCATION, filePath),
  onDuplicatesProgress: (callback: (data: DuplicateScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DuplicateScanProgress) =>
      callback(data)
    ipcRenderer.on(IPC.DUPLICATES_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.DUPLICATES_PROGRESS, handler)
    }
  },

  // Large File Finder
  largeFilesSelectDir: (): Promise<string | null> => ipcRenderer.invoke(IPC.LARGE_FILES_SELECT_DIR),
  largeFilesScan: (options: LargeFileScanOptions): Promise<LargeFileScanResult> =>
    ipcRenderer.invoke(IPC.LARGE_FILES_SCAN, options),
  largeFilesCancel: (): Promise<void> => ipcRenderer.invoke(IPC.LARGE_FILES_CANCEL),
  largeFilesDelete: (paths: string[], mode: LargeFileDeleteMode): Promise<LargeFileDeleteResult> =>
    ipcRenderer.invoke(IPC.LARGE_FILES_DELETE, paths, mode),
  largeFilesOpenLocation: (filePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.LARGE_FILES_OPEN_LOCATION, filePath),
  onLargeFilesProgress: (callback: (data: LargeFileScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: LargeFileScanProgress) =>
      callback(data)
    ipcRenderer.on(IPC.LARGE_FILES_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.LARGE_FILES_PROGRESS, handler)
    }
  },

  // Downloads Review
  downloadsScan: (): Promise<DownloadsScanResult> => ipcRenderer.invoke(IPC.DOWNLOADS_SCAN),
  downloadsTrash: (scanId: string, ids: string[]): Promise<DownloadsTrashResult> =>
    ipcRenderer.invoke(IPC.DOWNLOADS_TRASH, scanId, ids),
  downloadsReveal: (scanId: string, id: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DOWNLOADS_REVEAL, scanId, id),

  // Empty Folder Cleaner
  emptyFoldersSelectDir: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC.EMPTY_FOLDERS_SELECT_DIR),
  emptyFoldersScan: (options: EmptyFolderScanOptions): Promise<EmptyFolderScanResult> =>
    ipcRenderer.invoke(IPC.EMPTY_FOLDERS_SCAN, options),
  emptyFoldersCancel: (): Promise<void> => ipcRenderer.invoke(IPC.EMPTY_FOLDERS_CANCEL),
  emptyFoldersDelete: (paths: string[], mode: string): Promise<EmptyFolderDeleteResult> =>
    ipcRenderer.invoke(IPC.EMPTY_FOLDERS_DELETE, paths, mode),
  emptyFoldersOpenLocation: (folderPath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.EMPTY_FOLDERS_OPEN_LOCATION, folderPath),
  onEmptyFoldersProgress: (callback: (data: EmptyFolderScanProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: EmptyFolderScanProgress) =>
      callback(data)
    ipcRenderer.on(IPC.EMPTY_FOLDERS_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.EMPTY_FOLDERS_PROGRESS, handler)
    }
  },

  // File Shredder
  shredderSelectFiles: (): Promise<ShredderEntry[]> =>
    ipcRenderer.invoke(IPC.SHREDDER_SELECT_FILES),
  shredderSelectFolders: (): Promise<ShredderEntry[]> =>
    ipcRenderer.invoke(IPC.SHREDDER_SELECT_FOLDERS),
  shredderShred: (paths: string[]): Promise<ShredderResult> =>
    ipcRenderer.invoke(IPC.SHREDDER_SHRED, paths),
  shredderCancel: (): Promise<void> => ipcRenderer.invoke(IPC.SHREDDER_CANCEL),
  shredderOpenLocation: (filePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.SHREDDER_OPEN_LOCATION, filePath),
  onShredderProgress: (callback: (data: ShredderProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: ShredderProgress) => callback(data)
    ipcRenderer.on(IPC.SHREDDER_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.SHREDDER_PROGRESS, handler)
    }
  },

  // Threat Monitor
  threatMonitorGetSnapshot: (): Promise<ThreatSnapshot | null> =>
    ipcRenderer.invoke(IPC.THREAT_MONITOR_GET_SNAPSHOT),
  onThreatMonitorUpdated: (callback: (data: ThreatSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: ThreatSnapshot) => callback(data)
    ipcRenderer.on(IPC.THREAT_MONITOR_UPDATED, handler)
    return () => {
      ipcRenderer.removeListener(IPC.THREAT_MONITOR_UPDATED, handler)
    }
  },

  // CVE Scanner
  cveFetch: (opts?: {
    page?: number
    severity?: string
    search?: string
  }): Promise<CvePageResult> => ipcRenderer.invoke(IPC.CVE_FETCH, opts),
  onCveUpdated: (callback: (data: CvePageResult) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: CvePageResult) => callback(data)
    ipcRenderer.on(IPC.CVE_UPDATED, handler)
    return () => {
      ipcRenderer.removeListener(IPC.CVE_UPDATED, handler)
    }
  },

  // Breach Monitor
  breachMonitorFetch: (): Promise<BreachMonitorResult> =>
    ipcRenderer.invoke(IPC.BREACH_MONITOR_FETCH),
  breachMonitorAdd: (emails: string[]): Promise<BreachMonitorResult> =>
    ipcRenderer.invoke(IPC.BREACH_MONITOR_ADD, emails),
  breachMonitorRemove: (email: string): Promise<void> =>
    ipcRenderer.invoke(IPC.BREACH_MONITOR_REMOVE, email),
  breachMonitorAcknowledge: (breachIds: string[]): Promise<BreachAcknowledgeResult> =>
    ipcRenderer.invoke(IPC.BREACH_MONITOR_ACKNOWLEDGE, breachIds),

  // Progress events
  onScanProgress: (callback: (data: ProgressData) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: ProgressData) => callback(data)
    ipcRenderer.on(IPC.SCAN_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.SCAN_PROGRESS, handler)
    }
  },
  onRegistryFixProgress: (
    callback: (data: { current: number; total: number; currentEntry: string }) => void
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      data: { current: number; total: number; currentEntry: string }
    ) => callback(data)
    ipcRenderer.on(IPC.REGISTRY_FIX_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.REGISTRY_FIX_PROGRESS, handler)
    }
  },

  diagnosticsCapabilities: (): Promise<DiagnosticCapabilities> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'capabilities'),
  diagnosticsStatus: (): Promise<{
    rows: DiagnosticSummary[]
    activeId: string | null
    elapsedMs: number
    error: string | null
  }> => ipcRenderer.invoke(IPC.DIAGNOSTICS, 'status'),
  diagnosticsStart: (seconds: number, processes: boolean): Promise<string> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'start', seconds, processes),
  diagnosticsStop: (): Promise<void> => ipcRenderer.invoke(IPC.DIAGNOSTICS, 'stop'),
  diagnosticsGet: (id: string): Promise<DiagnosticSession> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'get', id),
  diagnosticsEdit: (
    id: string,
    details: { title: string; notes: string; pinned: boolean }
  ): Promise<void> => ipcRenderer.invoke(IPC.DIAGNOSTICS, 'edit', id, details),
  diagnosticsPreview: (id: string, processes: boolean): Promise<DiagnosticPreview> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'preview', id, processes),
  diagnosticsUpload: (token: string): Promise<DiagnosticSession> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'upload', token),
  diagnosticsRefresh: (id: string): Promise<DiagnosticSession> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'refresh', id),
  diagnosticsDeleteCloud: (id: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'deleteCloud', id),
  diagnosticsRemove: (id: string): Promise<void> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'remove', id),
  diagnosticsExport: (id: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.DIAGNOSTICS, 'export', id),

  // Game Mode
  gameModeActivate: (config: GameModeConfig): Promise<GameModeActivateResult> =>
    ipcRenderer.invoke(IPC.GAME_MODE_ACTIVATE, config),
  gameModeDeactivate: (): Promise<GameModeDeactivateResult> =>
    ipcRenderer.invoke(IPC.GAME_MODE_DEACTIVATE),
  gameModeStatus: (): Promise<GameModeStatus> => ipcRenderer.invoke(IPC.GAME_MODE_STATUS),
  gameModeDiscardPending: (): Promise<{ discarded: boolean; reason?: string }> =>
    ipcRenderer.invoke(IPC.GAME_MODE_DISCARD_PENDING),
  onGameModeProgress: (callback: (data: GameModeProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: GameModeProgress) => callback(data)
    ipcRenderer.on(IPC.GAME_MODE_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC.GAME_MODE_PROGRESS, handler)
    }
  },
  onGameModeAutoEvent: (
    callback: (data: { type: 'game-detected' | 'game-exited'; processName: string | null }) => void
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      data: { type: 'game-detected' | 'game-exited'; processName: string | null }
    ) => callback(data)
    ipcRenderer.on(IPC.GAME_MODE_AUTO_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(IPC.GAME_MODE_AUTO_EVENT, handler)
    }
  }
}

export type KuduAPI = typeof api

contextBridge.exposeInMainWorld('kudu', api)
