<script setup lang="ts">
import { computed, onMounted, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { useGroupsStore } from '@/stores/groups'
import type { RecipeVisibility } from '@/types/api'

// "Wer sieht es?" (design "rezepte-weg3b-a7"): private or the user's
// households, as a radio group of two cards, and below who that is. Public
// recipes are not offered yet (RECIPE_PUBLIC_DISABLED).
const { t } = useI18n()
const draft = useRecipeDraft()
const groups = useGroupsStore()
const whoId = useId()

// The households are named below; after a reload the editor may be the first page.
onMounted(() => {
  if (groups.status === 'idle') void groups.load()
})

const OPTIONS: { value: RecipeVisibility; icon: IconName }[] = [
  { value: 'private', icon: 'lock' },
  { value: 'households', icon: 'home' },
]

const visibility = computed({
  get: () => draft.content.value.visibility,
  set: (value: RecipeVisibility) => draft.change({ ...draft.content.value, visibility: value }),
})

const who = computed(() => {
  if (visibility.value === 'private') return t('recipes.editor.visibility.privateText')
  const names = groups.groups.map((g) => g.name)
  // Only loaded groups say the user is in none; while they load or when
  // loading failed, the sentence names no one.
  if (names.length === 0) {
    return groups.status === 'ready'
      ? t('recipes.editor.visibility.noHousehold')
      : t('recipes.editor.visibility.householdsUnnamed')
  }
  return t('recipes.editor.visibility.householdsText', { names: names.join(', ') })
})
</script>

<template>
  <fieldset class="visibility" :aria-describedby="whoId">
    <legend class="title">{{ t('recipes.editor.visibility.title') }}</legend>
    <div class="options">
      <label
        v-for="option in OPTIONS"
        :key="option.value"
        :class="['option', `option--${option.value}`]"
      >
        <input
          v-model="visibility"
          type="radio"
          class="sr-only"
          name="recipe-visibility"
          :value="option.value"
        />
        <span class="icon" aria-hidden="true"><BaseIcon :name="option.icon" :size="18" /></span>
        {{ t(`recipes.editor.visibility.${option.value}`) }}
      </label>
    </div>
    <p :id="whoId" class="who">
      <BaseIcon class="who-icon" name="users" :size="20" />
      <span>{{ who }}</span>
    </p>
  </fieldset>
</template>

<style scoped>
.visibility {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.title {
  margin-bottom: var(--space-3);
  padding: 0 var(--space-1);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-black);
}

.options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr));
  gap: 0.625rem;
}

.option {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.75rem;
  box-sizing: border-box;
  padding: var(--space-2) var(--space-3);
  border: var(--border-width-md) solid var(--color-divider);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  line-height: 1.25;
  cursor: pointer;
}

.option:has(input:checked) {
  border-color: var(--color-primary);
  background: var(--color-row-selected-bg);
  box-shadow: var(--shadow-sticker);
}

.option:has(input:focus-visible) {
  outline: var(--border-width-lg) solid var(--color-focus);
  outline-offset: var(--border-width-lg);
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  color: var(--color-on-accent);
}

.option--private .icon {
  background: var(--color-accent-lilac);
}

.option--households .icon {
  background: var(--color-accent-sky);
}

.who-icon {
  flex: none;
}

.who > span {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: break-word;
}

.who {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3) 0.875rem;
  border-radius: var(--radius-lg);
  background: var(--color-muted-bg);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  line-height: 1.3125rem;
}

/* A 320px phone at about 170 % and more: the icon stands above the text, so
   "Haushalte" stays whole. */
@media (width < 12rem) {
  .option,
  .who {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }
}
</style>
