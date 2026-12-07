import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18next from 'i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../../../shared/languages'

const localePath = resolve('src/renderer/src/locales')
const readSettings = (code: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(localePath, code, 'settings.json'), 'utf8'))

describe('settings localization fallback', () => {
  it('resolves the startup tray strings for every shipped language', async () => {
    const english = readSettings('en')

    for (const { code } of LANGUAGES) {
      const instance = i18next.createInstance()
      await instance.init({
        lng: code,
        fallbackLng: 'en',
        resources: {
          [code]: { settings: readSettings(code) },
          ...(code === 'en' ? {} : { en: { settings: english } })
        }
      })

      expect(instance.t('settings:startMinimizedToTrayLabel')).toBe(
        english.startMinimizedToTrayLabel
      )
      expect(instance.t('settings:startMinimizedToTrayDesc')).toBe(
        english.startMinimizedToTrayDesc
      )
    }
  })
})
