<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBackToRecipes } from '@/composables/useBackToRecipes'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { trimSpace } from '@/services/recipeContent'
import { useRecipesStore } from '@/stores/recipes'

import SaveButton from './SaveButton.vue'

// The head of the two columns (designs "rezepte-weg3b-d6", "d7"): the way
// back to the recipes as breadcrumbs, "Rezepte › Neues Rezept" (a change:
// the name the recipe is saved with), the status line, and "Abbrechen" and
// "Speichern" as the bar at the end of the phone has them. Leaving runs
// through the editor's leave guard, the link too. While saving, only
// "Speichern" stays usable, busy; offline the status line says why it is
// locked.
defineProps<{ status: string; saving: boolean }>()
defineEmits<{ close: []; recipes: []; save: [] }>()

const { t } = useI18n()
const { online } = useOnlineStatus()
const draft = useRecipeDraft()
const recipes = useRecipesStore()
const heading = useTemplateRef<HTMLHeadingElement>('heading')
const saveButton = useTemplateRef<InstanceType<typeof SaveButton>>('saveButton')
const statusId = useId()
const { href } = useBackToRecipes()

const crumb = computed(() => {
  if (!draft.edit) return t('recipes.editor.newTitle')
  // Deleted elsewhere, the name it was saved with (#409).
  const saved = recipes.get(draft.id) ?? draft.base
  return trimSpace(saved?.title ?? '') || t('recipes.editor.editTitle')
})

defineExpose({
  focus: () => heading.value?.focus(),
  focusSave: () => saveButton.value?.focus(),
  saveHasFocus: () => saveButton.value?.hasFocus() ?? false,
})
</script>

<template>
  <header class="head">
    <div class="where" :inert="saving || undefined">
      <nav :aria-label="t('recipes.editor.crumbs')">
        <ol class="crumbs">
          <li>
            <!-- exact: with a modifier key the browser opens the link itself. -->
            <a class="crumb-link" :href="href" @click.exact.prevent="$emit('recipes')">
              {{ t('recipes.title') }}
            </a>
            <span class="separator" aria-hidden="true">›</span>
          </li>
          <li aria-current="page">
            <h1 ref="heading" class="crumb-current" tabindex="-1">{{ crumb }}</h1>
          </li>
        </ol>
      </nav>
      <p :id="statusId" class="status">{{ status }}</p>
    </div>
    <div class="actions">
      <button type="button" class="cancel" :inert="saving || undefined" @click="$emit('close')">
        {{ t('recipes.editor.cancel') }}
      </button>
      <SaveButton
        ref="saveButton"
        compact
        :locked="!online"
        :saving="saving"
        :reason="statusId"
        @save="$emit('save')"
      />
    </div>
  </header>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.where {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--color-text-muted);
}

.crumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.9375rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.25rem;
}

.crumbs li {
  min-width: 0;
}

.crumb-link {
  color: inherit;
}

.separator {
  margin: 0 0.3em;
}

.crumb-current {
  margin: 0;
  overflow-wrap: anywhere;
  font: inherit;
}

.status {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  line-height: 1.1875rem;
}

.actions {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  margin-left: auto;
}

.cancel {
  display: flex;
  align-items: center;
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 1.125rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}
</style>
