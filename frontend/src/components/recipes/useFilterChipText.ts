import { useI18n } from 'vue-i18n'

import type { FilterChip } from '@/services/recipeFilter'

/**
 * The text of an active filter as its chip shows it: "Vegetarisch",
 * "Bis 45 Min.", "Mit Linsen", "Ohne Eier". Shared by the chips above the
 * tiles, the terms in the sheet and the suggestions when nothing passes.
 */
export function useFilterChipText(): (chip: FilterChip) => string {
  const { t } = useI18n()
  return (chip) => {
    switch (chip.kind) {
      case 'classification':
        return t(`recipes.tags.${chip.key}.${chip.value}`)
      case 'time':
        return t('recipes.filter.timeStep', { minutes: chip.minutes })
      case 'include':
        return t('recipes.filter.with', { term: chip.term })
      case 'exclude':
        return t('recipes.filter.without', { term: chip.term })
    }
  }
}

/** A key for a chip that stays the same while it is shown (v-for). */
export function filterChipKey(chip: FilterChip): string {
  switch (chip.kind) {
    case 'classification':
      return `${chip.key}:${chip.value}`
    case 'time':
      return `time:${chip.minutes}`
    default:
      return `${chip.kind}:${chip.term}`
  }
}
