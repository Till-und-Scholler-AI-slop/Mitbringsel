<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { draftChanges } from '@/composables/useRecipeDraft'
import { contentOf } from '@/services/recipeContent'
import { useAuthStore } from '@/stores/auth'
import { useRecipesStore, type MineEntry } from '@/stores/recipes'

// The own recipes and the drafts of this device, as a plain list: a stopgap
// entry until the collection area (A7 of #285) also lists the recipes of
// the households and saved ones. It shows what is stored here at once and
// syncs the own recipes with the server in the background (online, where
// the server serves recipes); a failed sync leaves the stored state, so the
// list shows no network error. Offline it only says what still works.
// "Neues Rezept" opens the editor with a new draft.

const { t } = useI18n()
const auth = useAuthStore()
const recipes = useRecipesStore()
const { online } = useOnlineStatus()

const loaded = ref(false)
// Only while nothing is known yet: entries held from earlier show at once,
// and a sync only keeps the line up while there is nothing to show.
const loading = computed(
  () => recipes.mine.length === 0 && (!loaded.value || recipes.status === 'loading'),
)

onMounted(async () => {
  // sync() never throws, and joins a sync that runs already (e.g. the one
  // after the socket's `ready`). Elsewhere the recipe routes answer 404.
  if (auth.recipesEnabled && online.value) void recipes.sync()
  try {
    await recipes.loadLocal()
  } finally {
    loaded.value = true
  }
})

interface Row {
  id: string
  title: string
  isDraft: boolean
  details: string
  to: RouteLocationRaw
}

function rowOf(entry: MineEntry): Row {
  // What the user wrote last: the draft if there is one.
  const content = entry.draft?.content ?? (entry.recipe ? contentOf(entry.recipe) : null)
  const title = content?.title.trim() || entry.recipe?.title || t('recipes.list.untitled')
  const servings = content?.servings ?? 0
  const ingredients = content?.ingredients?.length ?? 0
  // A draft never saved opens the editor; a saved recipe its read page,
  // which offers to go on with its draft.
  const editing = entry.recipe === null
  return {
    id: entry.id,
    title,
    // A change opened and left as it was is no draft to go on with.
    isDraft: entry.draft !== null && draftChanges(entry.draft, entry.recipe),
    details: [
      t('recipes.list.servings', { count: servings }),
      t('recipes.list.ingredients', { count: ingredients }),
    ].join(' · '),
    to: { name: editing ? 'recipe-edit' : 'recipe', params: { id: entry.id } },
  }
}

const rows = computed(() => recipes.mine.map(rowOf))
</script>

<template>
  <AppFrame section="recipes">
    <div class="recipes">
      <!-- On the phone a green header with the way back; on the desktop the
           plain top of the page, as the sidebar holds the way back. -->
      <header class="bar">
        <RouterLink class="back" :to="{ name: 'home' }" :aria-label="t('recipes.home')">
          <span class="back-circle" aria-hidden="true">
            <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
          </span>
        </RouterLink>
        <h1 class="title">{{ t('recipes.title') }}</h1>
      </header>

      <main class="content">
        <BaseOfflineNotice v-if="!online" class="offline" :text="t('recipes.list.offline')" />

        <RouterLink class="new press-sticker" :to="{ name: 'recipe-new' }">
          <BaseIcon name="plus" :size="20" :stroke-width="2.75" />
          {{ t('recipes.new') }}
        </RouterLink>

        <BaseLoadingState v-if="loading" :text="t('recipes.list.loading')" />

        <BaseEmptyState v-else-if="rows.length === 0" :title="t('recipes.list.empty')">
          <template #icon><BaseIcon name="chefHat" :size="24" /></template>
        </BaseEmptyState>

        <ul v-else class="rows">
          <li v-for="row in rows" :key="row.id">
            <RouterLink class="row press-sticker" :to="row.to">
              <span class="row-text">
                <span class="row-head">
                  <span class="row-title">{{ row.title }}</span>
                  <span v-if="row.isDraft" class="badge">{{ t('recipes.list.draft') }}</span>
                </span>
                <span class="row-details">{{ row.details }}</span>
              </span>
              <BaseIcon class="chevron" name="chevronRight" :size="22" :stroke-width="2.75" />
            </RouterLink>
          </li>
        </ul>

        <p class="hint">{{ t('recipes.list.hint') }}</p>
      </main>
    </div>
  </AppFrame>
</template>

<style scoped>
.recipes {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
}

.bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: calc(var(--space-2) + env(safe-area-inset-top)) var(--space-4) var(--space-4) 0.875rem;
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.back {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: var(--radius-full);
  color: inherit;
}

.back-circle {
  display: grid;
  place-items: center;
  width: 2.375rem;
  height: 2.375rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid currentColor;
  border-radius: var(--radius-full);
}

.title {
  margin: 0;
  min-width: 0;
  font-size: 1.875rem;
  font-weight: var(--font-weight-black);
  line-height: 2.125rem;
  letter-spacing: -0.03em;
  overflow-wrap: break-word;
}

.content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: 56rem;
  box-sizing: border-box;
  margin: 0 auto;
  padding: var(--space-5) var(--space-4) var(--space-8);
}

.new {
  align-self: flex-start;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-5) 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  text-decoration: none;
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--size-touch);
  padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  text-decoration: none;
  box-shadow: var(--shadow-sticker);
}

.row-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.row-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1-5) var(--space-2);
}

.row-title {
  min-width: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  overflow-wrap: anywhere;
}

.badge {
  flex: none;
  padding: 1px var(--space-2);
  border-radius: var(--radius-full);
  background: var(--color-accent-lilac);
  color: var(--color-on-accent);
  font-size: 0.75rem;
  font-weight: var(--font-weight-heavy);
}

.row-details {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.chevron {
  flex: none;
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

@media (min-width: 48rem) {
  /* The page top on the desktop: no green, no way back. */
  .bar {
    width: 100%;
    max-width: 56rem;
    box-sizing: border-box;
    margin: 0 auto;
    padding: 2.25rem var(--space-6) 0;
    border-radius: 0;
    background: none;
    color: var(--color-text);
  }

  .back {
    display: none;
  }

  .title {
    font-size: 2.75rem;
    line-height: 3.125rem;
  }

  .content {
    padding: var(--space-5) var(--space-6) 3.5rem;
  }
}
</style>
