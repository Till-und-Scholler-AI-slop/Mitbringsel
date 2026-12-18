import { computed, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LineFormat } from '@/services/ingredientLine'
import { decimalSeparatorFor } from '@/services/quickAdd'

/**
 * How ingredient lines read and are written in the current language: its
 * decimal sign and the unit words of `ingredientUnits` ("Dose", "Dosen").
 */
export function useLineFormat(): ComputedRef<LineFormat> {
  const { t, locale } = useI18n()
  return computed(() => ({
    decimalSeparator: decimalSeparatorFor(locale.value),
    unitWord: (unit, count) => t(`ingredientUnits.${unit}`, count),
  }))
}
