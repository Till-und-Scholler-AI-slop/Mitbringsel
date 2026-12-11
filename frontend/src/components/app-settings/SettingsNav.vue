<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { APP_VERSION } from '@/services/appVersion'

import { DESKTOP_SETTINGS_QUERY, SETTINGS_NAV_GROUPS } from './sections'

const { t } = useI18n()
const route = useRoute()
const idPrefix = useId()
// On desktop, switching sections replaces the history entry so browser back
// returns straight to the page behind the overlay.
const isDesktop = useMediaQuery(DESKTOP_SETTINGS_QUERY)
</script>

<template>
  <nav class="nav" :aria-label="t('appSettings.navLabel')">
    <p class="title">{{ t('appSettings.title') }}</p>

    <div v-for="group in SETTINGS_NAV_GROUPS" :key="group.id" class="group">
      <span :id="`${idPrefix}-${group.id}`" class="group-label">{{ t(group.labelKey) }}</span>
      <ul :aria-labelledby="`${idPrefix}-${group.id}`" class="list">
        <li v-for="section in group.sections" :key="section.id">
          <RouterLink
            :to="{ name: section.routeName }"
            :replace="isDesktop"
            :aria-current="route.name === section.routeName ? 'page' : undefined"
            class="nav-link press-inset"
          >
            <span class="tile" :style="{ background: section.tileColor }" aria-hidden="true">
              <BaseIcon :name="section.icon" :size="18" />
            </span>
            <span>{{ t(section.titleKey) }}</span>
          </RouterLink>
        </li>
      </ul>
    </div>

    <span class="spacer" aria-hidden="true" />

    <p class="version">
      {{ t('appSettings.version', { app: t('app.name'), version: APP_VERSION }) }}
    </p>
  </nav>
</template>

<style scoped>
.nav {
  flex: 1 1 15rem;
  max-width: 17.5rem;
  display: flex;
  flex-direction: column;
  gap: 1.375rem;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-7) var(--space-4) 1.375rem;
  background: var(--color-bg);
  border-right: var(--border-width-sm) solid var(--color-divider);
}

.title {
  margin: 0;
  padding: 0 0.625rem;
  font-size: 1.375rem;
  line-height: 1.75rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.02em;
}

.group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.group-label {
  padding: 0 0.625rem;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.nav-link {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--size-touch);
  padding: 0 var(--space-4) 0 0.4375rem;
  border-radius: var(--radius-full);
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  text-decoration: none;
}

.nav-link:not([aria-current='page']):hover {
  background: color-mix(in srgb, var(--color-text) 7%, transparent);
}

.nav-link[aria-current='page'] {
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
}

.tile {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.125rem;
  height: 2.125rem;
  border-radius: var(--radius-full);
  color: var(--color-on-accent);
}

.spacer {
  flex: 1;
  min-height: var(--space-6);
}

.version {
  margin: 0;
  padding: 0 0.625rem;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-bold);
}
</style>
