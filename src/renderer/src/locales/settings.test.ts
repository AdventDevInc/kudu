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

      // Each language resolves its own translation once the translation bot has
      // added one, and falls back to English until then — never the raw key.
      const own = readSettings(code)
      for (const key of ['startMinimizedToTrayLabel', 'startMinimizedToTrayDesc']) {
        expect(english[key]).toBeTruthy()
        expect(instance.t(`settings:${key}`)).toBe(own[key] || english[key])
      }
    }
  })
})
