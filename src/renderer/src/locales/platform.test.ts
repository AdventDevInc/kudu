import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18next from 'i18next'
import { describe, expect, it } from 'vitest'
import macos from './en/macos.json'
import { applyMacTranslations } from './platform'
import { getPlatformInfo } from '../../../shared/platform-info'

const en = Object.fromEntries(
  Object.keys(macos).map((namespace) => [
    namespace,
    JSON.parse(readFileSync(resolve('src/renderer/src/locales/en', namespace + '.json'), 'utf8'))
  ])
)

function checkKeys(original: Record<string, unknown>, overrides: Record<string, unknown>) {
  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value === 'string') {
      expect(original[key], key).toBeTypeOf('string')
      const variables = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort()
      expect(variables(value), key).toEqual(variables(original[key] as string))
    } else {
      expect(original[key], key).toBeTypeOf('object')
      checkKeys(original[key] as Record<string, unknown>, value as Record<string, unknown>)
    }
  }
}

describe('macOS terminology', () => {
  it('overrides existing strings and preserves their interpolation variables', () => {
    checkKeys(en, macos)
  })

  it('uses localized Mac strings and falls back to Mac wording for missing translations', async () => {
    const instance = i18next.createInstance()
    const resources = {
      en: { ...structuredClone(en), macos },
      fr: {
        hardening: { privacyCategories: { searchLabel: 'Recherche et Cortana' } },
        macos: { cleaner: { categoryRecycleBin: 'Corbeille' } }
      }
    }
    await instance.init({ resources, lng: 'en', fallbackLng: 'en' })
    expect(instance.t('hardening:privacyCategories.searchLabel')).toBe('Search & Cortana')
    applyMacTranslations(instance, resources)
    await instance.changeLanguage('fr')
    expect(instance.t('cleaner:categoryRecycleBin')).toBe('Corbeille')
    expect(instance.t('hardening:privacyCategories.searchLabel')).toBe('Safari & Spotlight')
    expect(instance.t('emptyFolders:confirmRecycleDesc', { count: 3 })).toContain('3 empty folders')
    expect(instance.t('emptyFolders:confirmPermanentDesc', { count: 3 })).toContain('permanently deleted')
  })

  it('exposes registry controls only on platforms that support them from first render', () => {
    expect(getPlatformInfo('win32').features.registry).toBe(true)
    expect(getPlatformInfo('darwin').features.registry).toBe(false)
  })
})
