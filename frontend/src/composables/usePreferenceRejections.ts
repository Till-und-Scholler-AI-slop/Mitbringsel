import { onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'

import { useErrorText } from '@/composables/useErrorMessage'
import { usePreferencesStore } from '@/stores/preferences'
import { useToastsStore } from '@/stores/toasts'

/**
 * Shows an error toast whenever the server refuses a preference change
 * (language or theme). Mounted once in App.vue.
 */
export function usePreferenceRejections(): void {
  const { t } = useI18n()
  const errorText = useErrorText()
  const preferences = usePreferencesStore()
  const toasts = useToastsStore()

  const stop = preferences.onRejected((rejection) =>
    toasts.show({
      kind: 'error',
      text: t('preferences.saveFailed'),
      detail: errorText(rejection.code),
    }),
  )
  onScopeDispose(stop)
}
