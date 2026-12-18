import { describe, expect, it } from 'vitest'
import {
  isStartupLaunch,
  shouldRestoreForSecondInstance,
  shouldStartHidden
} from './startup-window'

describe('startup window behavior', () => {
  it('recognizes the explicit startup flag on every desktop platform', () => {
    expect(isStartupLaunch(['kudu.exe', '--startup'], 'win32', false)).toBe(true)
    expect(isStartupLaunch(['kudu'], 'linux', false)).toBe(false)
  })

  it('recognizes macOS login-item launches without relying on argv', () => {
    expect(isStartupLaunch(['/Applications/Kudu.app'], 'darwin', true)).toBe(true)
    expect(isStartupLaunch(['/Applications/Kudu.app'], 'darwin', false)).toBe(false)
  })

  it('hides only when the startup preference and tray are both available', () => {
    expect(
      shouldStartHidden({
        isInitialWindow: true,
        isStartupLaunch: true,
        startMinimizedToTray: true,
        hasTray: true
      })
    ).toBe(true)
    expect(
      shouldStartHidden({
        isInitialWindow: false,
        isStartupLaunch: true,
        startMinimizedToTray: true,
        hasTray: true
      })
    ).toBe(false)
    expect(
      shouldStartHidden({
        isInitialWindow: true,
        isStartupLaunch: false,
        startMinimizedToTray: true,
        hasTray: true
      })
    ).toBe(false)
    expect(
      shouldStartHidden({
        isInitialWindow: true,
        isStartupLaunch: true,
        startMinimizedToTray: true,
        hasTray: false
      })
    ).toBe(false)
  })

  it('restores the existing instance for manual launches but not duplicate startup launches', () => {
    expect(shouldRestoreForSecondInstance(['kudu.exe'])).toBe(true)
    expect(shouldRestoreForSecondInstance(['kudu.exe', '--startup'])).toBe(false)
  })
})
