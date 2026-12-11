import { computed } from 'vue'

import type { Locale } from '@/i18n'
import { usePreferencesStore } from '@/stores/preferences'

/**
 * The active language and a way to switch it. Backed by the preferences store;
 * App.vue keeps vue-i18n and <html lang> in step.
 */
export function useLocale() {
  const preferences = usePreferencesStore()
  const locale = computed<Locale>(() => preferences.locale)

  return { locale, setLocale: preferences.setLocale }
}
