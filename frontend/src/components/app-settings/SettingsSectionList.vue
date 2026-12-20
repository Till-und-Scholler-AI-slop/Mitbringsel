<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { APP_VERSION } from '@/services/appVersion'

import { SETTINGS_NAV_GROUPS } from './sections'

const { t } = useI18n()
const idPrefix = useId()
</script>

<template>
  <div class="section-list">
    <div v-for="group in SETTINGS_NAV_GROUPS" :key="group.id" class="group">
      <span :id="`${idPrefix}-${group.id}`" class="group-label">{{ t(group.labelKey) }}</span>
      <ul :aria-labelledby="`${idPrefix}-${group.id}`" class="card">
        <li v-for="section in group.sections" :key="section.id" class="item">
          <RouterLink :to="{ name: section.routeName }" class="row press-inset">
            <span class="tile" :style="{ background: section.tileColor }" aria-hidden="true">
              <BaseIcon :name="section.icon" :size="20" />
            </span>
            <span class="copy">
              <span class="title">{{ t(section.titleKey) }}</span>
              <span class="summary">{{ t(section.summaryKey) }}</span>
            </span>
            <BaseIcon class="chevron" name="chevronRight" :size="20" :stroke-width="2.75" />
          </RouterLink>
        </li>
      </ul>
    </div>

    <p class="version">
      {{ t('appSettings.version', { app: t('app.name'), version: APP_VERSION }) }}
    </p>
  </div>
</template>

<style scoped>
.section-list {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.group-label {
  padding: 0 var(--space-1-5);
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.card {
  container-type: inline-size;
  list-style: none;
  margin: 0;
  padding: var(--space-1-5);
  display: flex;
  flex-direction: column;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker);
}

.item + .item {
  border-top: 1.5px solid var(--color-divider);
}

.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 4.25rem;
  padding: var(--space-2) 0.625rem;
  border-radius: 0.875rem;
  color: var(--color-text);
  text-decoration: none;
}

.row:hover {
  background: var(--color-bg);
}

.tile {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.625rem;
  height: 2.625rem;
  border-radius: var(--radius-full);
  color: var(--color-on-accent);
}

.copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.title {
  font-size: 1.0625rem;
  line-height: 1.375rem;
  font-weight: var(--font-weight-black);
  /* A word wider than the row breaks instead of running under the chevron
     or out of the screen. */
  overflow-wrap: break-word;
  hyphens: auto;
}

.summary {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.1875rem;
  font-weight: var(--font-weight-medium);
}

.chevron {
  flex: none;
}

/* A narrow card, as with a large font on the phone: the tile and the
   chevron keep the first line, the title and summary get the whole width
   below them, so "Allgemein" does not break after a few letters. */
@container (width < 15rem) {
  .row {
    flex-wrap: wrap;
  }

  .copy {
    order: 1;
    flex-basis: 100%;
  }

  .chevron {
    margin-left: auto;
  }
}

.version {
  margin: var(--space-1-5) var(--space-1-5) 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-bold);
}
</style>
