<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import {
  classificationsOf,
  toggleClassification,
  type Classification,
} from '@/services/recipeClassify'

import ClassifyDialog from './ClassifyDialog.vue'

// "Einordnen" at the end (designs "rezepte-weg3b-c5", "d5"): what is chosen
// as chips with × and "Alle Gruppen" for the sheet with every group. The
// guesses of a7 ("Passt vielleicht") come later with the suggestions.
const { t } = useI18n()
const draft = useRecipeDraft()
const card = useTemplateRef<HTMLElement>('card')
const open = ref(false)

const chosen = computed(() => classificationsOf(draft.content.value))

function label(c: Classification): string {
  return t(`recipes.tags.${c.key}.${c.value}`)
}

// The focus goes to the chip that takes the place of the removed one, or
// to "Alle Gruppen" after the last.
async function remove(c: Classification, index: number) {
  draft.change(toggleClassification(draft.content.value, c.key, c.value))
  await nextTick()
  const chips = card.value?.querySelectorAll<HTMLElement>('.chip') ?? []
  ;(
    chips[Math.min(index, chips.length - 1)] ?? card.value?.querySelector<HTMLElement>('.all')
  )?.focus()
}
</script>

<template>
  <section ref="card" class="classify">
    <div class="head">
      <h3 class="title">{{ t('recipes.editor.classify.title') }}</h3>
      <span class="summary">
        {{
          chosen.length > 0
            ? t('recipes.editor.classify.chosen', { count: chosen.length })
            : t('recipes.editor.classify.optional')
        }}
      </span>
    </div>
    <ul v-if="chosen.length > 0" class="chips">
      <li v-for="(c, i) in chosen" :key="`${c.key}-${c.value}`">
        <button
          type="button"
          class="chip"
          :aria-label="t('recipes.editor.classify.remove', { value: label(c) })"
          @click="remove(c, i)"
        >
          {{ label(c) }}
          <BaseIcon class="chip-icon" name="close" :size="16" :stroke-width="2.75" />
        </button>
      </li>
    </ul>
    <button type="button" class="all" aria-haspopup="dialog" @click="open = true">
      <span class="all-text">
        <span class="all-title"
          >{{ t('recipes.editor.classify.all') }}<span class="sr-only">: </span></span
        >
        <span class="all-groups">{{ t('recipes.editor.classify.groups') }}</span>
      </span>
      <BaseIcon name="chevronRight" :size="20" :stroke-width="2.75" />
    </button>
  </section>
  <ClassifyDialog v-model:open="open" />
</template>

<style scoped>
.classify {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: 0.875rem;
  border-radius: 1.375rem;
  background: var(--color-surface);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
}

.summary {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.chip {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-3) 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-full);
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

/* A chip is never wider than the card: at a large font on a small phone its
   word breaks (with a hyphen where the browser can), the × keeps its size. */
.chips li {
  max-width: 100%;
}

.chip {
  max-width: 100%;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.chip-icon {
  flex: none;
}

.all {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3.25rem;
  box-sizing: border-box;
  padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.all-text {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  column-gap: var(--space-2);
}

.all-title {
  flex: none;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
}

.all-groups {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* A 320px phone at about 170 % and more: the groups stand below the title,
   which has no room beside them. */
@media (width < 12rem) {
  .all-text {
    flex-direction: column;
  }

  .all-title,
  .all-groups {
    max-width: 100%;
  }
}
</style>
