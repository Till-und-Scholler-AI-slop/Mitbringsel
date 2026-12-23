<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useRecipesStore } from '@/stores/recipes'

// The recipe an item comes from, at the top of its form (design
// "rezept-formular-*"): a link that opens the recipe. Without a name (the user
// cannot read it, or this device does not know it) it only says that there is
// one. Nothing for an own recipe that was deleted. While the name may still
// come (just after a start), that line keeps its place unseen.
const props = defineProps<{ recipeId: string }>()

const { t } = useI18n()
const recipes = useRecipesStore()
const origin = computed(() => recipes.originOf(props.recipeId))
</script>

<template>
  <div v-if="origin" class="field">
    <RouterLink
      v-if="origin.title !== null"
      class="origin press-inset"
      :to="{ name: 'recipe', params: { id: recipeId } }"
    >
      <span class="icon" aria-hidden="true">
        <BaseIcon class="hat" name="chefHat" :size="20" :stroke-width="2.25" />
      </span>
      <!-- The space keeps the two apart in the name of the link. -->
      <span class="text">
        <span class="label">{{ t('list.itemForm.fromRecipe') }}</span
        >{{ ' ' }}<span class="title">{{ origin.title }}</span>
      </span>
      <BaseIcon class="chevron" name="chevronRight" :size="20" />
    </RouterLink>
    <p v-else :class="['origin', 'origin--unknown', { 'origin--pending': origin.pending }]">
      <span class="icon" aria-hidden="true">
        <BaseIcon class="hat" name="chefHat" :size="20" :stroke-width="2.25" />
      </span>
      <span class="text">
        <span class="title">{{ t('list.itemForm.fromUnknownRecipe') }}</span>
      </span>
    </p>
  </div>
</template>

<style scoped>
.field {
  container: item-recipe-field / inline-size;
}

.origin {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.5rem;
  box-sizing: border-box;
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  text-decoration: none;
}

.origin--unknown {
  min-height: 3rem;
}

.origin--pending {
  visibility: hidden;
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: var(--radius-full);
  background: var(--color-surface);
}

.hat {
  width: 1.25rem;
  height: 1.25rem;
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.label {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-semibold);
}

.title {
  font-size: var(--font-size-md);
  line-height: 1.3125rem;
  font-weight: var(--font-weight-heavy);
  overflow-wrap: anywhere;
  hyphens: auto;
}

.origin--unknown .title {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}

.chevron {
  flex: none;
  color: var(--color-text-muted);
}

/* A large font on the phone: the name gets the whole width. */
@container item-recipe-field (width < 16rem) {
  .origin {
    padding: var(--space-3) var(--space-4);
  }

  .icon,
  .chevron {
    display: none;
  }
}
</style>
