import type { RouteRecordNameGeneric } from 'vue-router'

import type { IconName } from '@/components/base/icons'

// From this width the settings page renders as a two-column desktop frame
// instead of the phone header and section list. SettingsSection, SettingsRow,
// ThemeSegmentControl and GeneralSettingsView repeat 48rem in CSS, since a
// media query cannot read a custom property.
export const DESKTOP_SETTINGS_QUERY = '(min-width: 48rem)'

export type SettingsSectionId = 'general' | 'account'

export interface SettingsSectionMeta {
  id: SettingsSectionId
  routeName: 'settings-general' | 'settings-account'
  icon: IconName
  tileColor: string
  titleKey: string
  summaryKey: string
  subtitleKey: string
}

export interface SettingsNavGroup {
  id: 'personal'
  labelKey: string
  sections: readonly SettingsSectionMeta[]
}

export const SETTINGS_NAV_GROUPS: readonly SettingsNavGroup[] = [
  {
    id: 'personal',
    labelKey: 'appSettings.groups.personal',
    sections: [
      {
        id: 'general',
        routeName: 'settings-general',
        icon: 'sliders',
        tileColor: 'var(--color-accent-sky)',
        titleKey: 'appSettings.sections.general.title',
        summaryKey: 'appSettings.sections.general.summary',
        subtitleKey: 'appSettings.sections.general.subtitle',
      },
      {
        id: 'account',
        routeName: 'settings-account',
        icon: 'user',
        tileColor: 'var(--color-accent-lilac)',
        titleKey: 'appSettings.sections.account.title',
        summaryKey: 'appSettings.sections.account.summary',
        subtitleKey: 'appSettings.sections.account.subtitle',
      },
    ],
  },
]

const SECTIONS_BY_ROUTE: ReadonlyMap<string, SettingsSectionMeta> = new Map(
  SETTINGS_NAV_GROUPS.flatMap((group) =>
    group.sections.map((section) => [section.routeName, section] as const),
  ),
)

/** Looks up the section metadata for a settings child route name. */
export function sectionByRouteName(
  name: RouteRecordNameGeneric | null | undefined,
): SettingsSectionMeta | undefined {
  return typeof name === 'string' ? SECTIONS_BY_ROUTE.get(name) : undefined
}
