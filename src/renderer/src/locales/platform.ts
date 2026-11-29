import type { i18n } from 'i18next'

/** Apply the Mac wording before the first render, including to languages selected later. */
export function applyMacTranslations(
  instance: i18n,
  resources: Record<string, Record<string, Record<string, unknown>>>
): void {
  for (const [language, bundles] of Object.entries(resources)) {
    for (const [namespace, english] of Object.entries(resources.en.macos)) {
      // A missing Mac translation should fall back to the English Mac text, even when
      // the current language already has a translation of the original Windows text.
      instance.addResourceBundle(language, namespace, english, true, true)
      const translated = bundles.macos?.[namespace]
      if (language !== 'en' && translated) {
        instance.addResourceBundle(language, namespace, translated, true, true)
      }
    }
  }
}
