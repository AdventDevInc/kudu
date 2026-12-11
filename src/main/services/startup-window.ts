export interface StartupWindowContext {
  isInitialWindow: boolean
  isStartupLaunch: boolean
  startMinimizedToTray: boolean
  hasTray: boolean
}

/** Return true when the current process was launched by the configured login item. */
export function isStartupLaunch(
  argv: readonly string[],
  platform: NodeJS.Platform,
  wasOpenedAtLogin: boolean
): boolean {
  return argv.includes('--startup') || (platform === 'darwin' && wasOpenedAtLogin)
}

/** Only an automatic launch with a usable tray should suppress the first window. */
export function shouldStartHidden(context: StartupWindowContext): boolean {
  return (
    context.isInitialWindow &&
    context.isStartupLaunch &&
    context.startMinimizedToTray &&
    context.hasTray
  )
}

/** A duplicate automatic launch must not turn a silent startup into a visible window. */
export function shouldRestoreForSecondInstance(commandLine: readonly string[]): boolean {
  return !commandLine.includes('--startup')
}
