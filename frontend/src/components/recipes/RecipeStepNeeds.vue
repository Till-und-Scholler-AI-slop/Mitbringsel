<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ScaledIngredient } from '@/composables/useScaledIngredients'
import type { Recipe } from '@/types/api'

// What a step needs, in one line below its text (#649, boards
// "rezepte-kochen-mengen-a-*"): "2 EL Olivenöl · Salz". Notes are only on the
// slip.
const props = defineProps<{
  ingredients: ScaledIngredient[]
  /** The language of the recipe, the one of the names. */
  lang: Recipe['locale']
}>()

const { t, locale } = useI18n()

const parts = computed(() =>
  props.ingredients.map(({ name, amount, optional }) => ({
    name,
    amount,
    optional: optional ? ` (${t('recipes.editor.ingredient.optional')})` : '',
  })),
)

// Read out as one text, a single stop per step. Only names in another
// language than the app are marked, as each mark may become a stop.
const ownLang = computed(() => props.lang !== locale.value)
const spokenList = computed(() =>
  parts.value
    .map(({ name, amount, optional }) => [amount, name].filter(Boolean).join(' ') + optional)
    .join(', '),
)
</script>

<template>
  <i18n-t v-if="ownLang" keypath="recipes.read.stepNeeds" tag="p" class="sr-only spoken">
    <template #list>
      <template v-for="({ name, amount, optional }, i) in parts" :key="i"
        >{{ i > 0 ? ', ' : '' }}{{ amount ? `${amount} ` : '' }}<span :lang="lang">{{ name }}</span
        >{{ optional }}</template
      >
    </template>
  </i18n-t>
  <p v-else class="sr-only spoken">{{ t('recipes.read.stepNeeds', { list: spokenList }) }}</p>

  <p class="line" aria-hidden="true">
    <template v-for="({ name, amount, optional }, i) in parts" :key="i">
      <span class="item"
        ><template v-if="amount"
          ><b class="amount">{{ amount }}</b
          >{{ ' ' }}</template
        ><span :lang="lang">{{ name }}</span
        >{{ optional }}{{ i < parts.length - 1 ? '\u00a0·' : '' }}</span
      >{{ ' ' }}
    </template>
  </p>
</template>

<style scoped>
/* Copying a step takes what one sees, not the text twice. */
.spoken {
  -webkit-user-select: none;
  user-select: none;
}

.line {
  margin: var(--space-2) 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.5rem;
}

/* Amount and name stay on one line as long as they fit there. */
.item {
  display: inline-block;
  max-width: 100%;
  overflow-wrap: break-word;
  hyphens: auto;
}

.amount {
  color: var(--color-text);
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
}
</style>
