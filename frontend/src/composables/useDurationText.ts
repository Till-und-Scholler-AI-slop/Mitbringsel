import { useI18n } from 'vue-i18n'

/**
 * How long a recipe takes, in words: "35 Min.", "1 Std.", "1 Std. 15 Min."
 * (the editor's duration row and the read page).
 */
export function useDurationText() {
  const { t } = useI18n()
  return (minutes: number): string => {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    if (hours === 0) return t('recipes.editor.duration.minutes', { minutes })
    if (rest === 0) return t('recipes.editor.duration.hours', { hours })
    return t('recipes.editor.duration.hoursMinutes', { hours, minutes: rest })
  }
}
