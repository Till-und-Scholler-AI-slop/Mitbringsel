<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import type { CollectionEntry } from '@/services/recipeCollection'
import type { RecipeVisibility } from '@/types/api'

// The marks under a recipe tile (board "rezepte-bereich3-meine"): who sees
// an own recipe ("Privat", "Haushalte", "Öffentlich"), or "Entwurf" for a
// draft instead, and "nach Sophie" for an own copy. The author and the
// bookmark of other people's recipes come with the areas (PR 5).
const props = defineProps<{
  entry: Pick<CollectionEntry, 'mine' | 'draft' | 'visibility' | 'copiedFrom'>
}>()

const { t } = useI18n()

interface Mark {
  kind: RecipeVisibility | 'draft'
  icon: IconName
}

const ICON: Record<Mark['kind'], IconName> = {
  draft: 'pencil',
  private: 'lock',
  households: 'home',
  public: 'globe',
}
const ICON_SIZE = 14

const mark = computed<Mark | null>(() => {
  if (props.entry.draft) return { kind: 'draft', icon: ICON.draft }
  // Who sees it is only said of an own recipe.
  if (!props.entry.mine) return null
  return { kind: props.entry.visibility, icon: ICON[props.entry.visibility] }
})
</script>

<template>
  <span v-if="mark || entry.copiedFrom" class="marks">
    <span v-if="mark" class="mark" :class="`mark--${mark.kind}`">
      <BaseIcon :name="mark.icon" :size="ICON_SIZE" :stroke-width="2.75" />
      {{ t(`recipes.tile.${mark.kind}`) }}
    </span>
    <span v-if="entry.copiedFrom" class="copied">
      {{ t('recipes.tile.copiedFrom', { name: entry.copiedFrom }) }}
    </span>
  </span>
</template>

<style scoped>
.marks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1-5);
  margin-top: 3px;
}

.mark {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px;
  box-sizing: border-box;
  padding: 0 9px 0 7px;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  color: var(--color-on-accent);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1rem;
  white-space: nowrap;
}

/* Like the done items: a pale lilac that turns dark with the theme. */
.mark--private {
  border-color: var(--color-border);
  background: var(--color-muted-bg);
  color: var(--color-text);
}

.mark--households {
  background: var(--color-accent-sky);
}

.mark--public {
  background: var(--color-accent-sun);
}

/* As the note "unsaved changes" on the read page. */
.mark--draft {
  background: var(--color-accent-lilac);
}

.copied {
  min-width: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.125rem;
  overflow-wrap: anywhere;
}
</style>
