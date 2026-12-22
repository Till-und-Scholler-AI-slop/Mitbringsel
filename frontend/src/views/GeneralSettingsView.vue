<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import SettingsRow from '@/components/app-settings/SettingsRow.vue'
import SettingsSection from '@/components/app-settings/SettingsSection.vue'
import ThemeSegmentControl from '@/components/app-settings/ThemeSegmentControl.vue'
import { isSupported, LOCALE_NAMES, SUPPORTED_LOCALES } from '@/i18n'
import { usePreferencesStore } from '@/stores/preferences'

const { t } = useI18n()
const preferences = usePreferencesStore()

const langId = useId()
const langDescId = useId()
const themeLabelId = useId()
const themeDescId = useId()

function onLocaleChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (isSupported(value)) {
    preferences.setLocale(value)
  }
}
</script>

<template>
  <SettingsSection :title="t('appSettings.general.sectionTitle')">
    <SettingsRow
      :title="t('appSettings.general.language.title')"
      :description="t('appSettings.general.language.description')"
      :label-for="langId"
      :description-id="langDescId"
    >
      <div class="select-wrap">
        <select
          :id="langId"
          class="select"
          :aria-describedby="langDescId"
          :value="preferences.locale"
          @change="onLocaleChange"
        >
          <option v-for="code in SUPPORTED_LOCALES" :key="code" :value="code" :lang="code">
            {{ LOCALE_NAMES[code] }}
          </option>
        </select>
        <BaseIcon class="select-icon" name="chevronDown" :size="20" :stroke-width="2.75" />
      </div>
    </SettingsRow>

    <SettingsRow
      :title="t('appSettings.general.theme.title')"
      :description="t('appSettings.general.theme.description')"
      :label-id="themeLabelId"
      :description-id="themeDescId"
    >
      <ThemeSegmentControl
        :model-value="preferences.theme"
        :labelled-by="themeLabelId"
        :described-by="themeDescId"
        @update:model-value="preferences.setTheme"
      />
    </SettingsRow>
  </SettingsSection>
</template>

<style scoped>
.select-wrap {
  position: relative;
  width: 100%;
}

.select {
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  min-height: var(--size-touch);
  margin: 0;
  padding: 0 2.75rem 0 1.125rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.select-icon {
  position: absolute;
  right: var(--space-4);
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
  color: var(--color-text);
}

/* A narrow section (SettingsSection is the container), as with a large font
   on the phone: less room left and right of the language, so "Deutsch" is
   not cut off. */
@container (width < 15rem) {
  .select {
    /* The chevron is 20 px wide. */
    padding: 0 calc(var(--space-3) + 20px + var(--space-1)) 0 var(--space-3);
  }

  .select-icon {
    right: var(--space-3);
  }
}

/* Narrower still, a 320 px phone at 200 % (5.6rem): "Deutsch" needs all the
   room there is. The chevron brings its own space inside its 20 px. A 360 px
   phone at 200 % (6.9rem) has room enough with the rule above. */
@container (width < 6.75rem) {
  .select {
    padding: 0 calc(var(--space-1) + 20px) 0 var(--space-1);
  }

  .select-icon {
    right: var(--space-1);
  }
}

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .select-wrap {
    width: 13.75rem;
  }
}
</style>
