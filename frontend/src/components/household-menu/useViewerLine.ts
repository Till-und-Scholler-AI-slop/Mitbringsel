import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Group } from '@/types/api'

/**
 * The line below the household's name in the household menu: how many
 * members it has and the viewer's own role, e.g. "4 Mitglieder · du bist
 * Admin". Shared by the sheet (BaseDialog's subtitle) and the popover.
 */
export function useViewerLine(group: () => Group) {
  const { t } = useI18n()
  return computed(() => {
    const { members, role } = group()
    const count = members.length
    return t('householdMenu.viewer', { count, role: t(`settings.roles.${role}`) }, count)
  })
}
