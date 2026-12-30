<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import { useDurationText } from '@/composables/useDurationText'
import { classificationsOf, isClassified } from '@/services/recipeClassify'
import { contentOf } from '@/services/recipeContent'
import { sourceLink } from '@/services/recipeSource'
import type { Recipe, RecipeVisibility } from '@/types/api'

// What stands under the title of a recipe (boards "rezepte-ansicht-d-*"):
// who wrote someone else's recipe, or who sees an own one and whose recipe
// it is a copy of; how long it takes; the site it comes from (#648); the
// tags. The tiles say the same in small (RecipeMarks), without the source.
const props = defineProps<{ recipe: Recipe; own: boolean }>()

const { t } = useI18n()
const durationText = useDurationText()

const VISIBILITY_ICON: Record<RecipeVisibility, IconName> = {
  private: 'lock',
  households: 'home',
  public: 'globe',
}
const AVATAR_SIZE = 20

const source = computed(() => sourceLink(props.recipe.sourceUrl))

// "Vegan" says "Vegetarisch" too, which is stored with it.
const tags = computed(() => {
  const content = contentOf(props.recipe)
  const vegan = isClassified(content, 'diets', 'vegan')
  return classificationsOf(content).filter((tag) => !(vegan && tag.value === 'vegetarian'))
})
</script>

<template>
  <div class="facts">
    <div class="line">
      <span v-if="own" :class="['pill', 'visibility', `visibility--${recipe.visibility}`]">
        <BaseIcon :name="VISIBILITY_ICON[recipe.visibility]" :size="14" :stroke-width="2.75" />
        {{ t(`recipes.editor.visibility.${recipe.visibility}`) }}
      </span>
      <span v-else class="pill author">
        <BaseAvatar
          :name="recipe.author.displayName"
          :src="recipe.author.avatarUrl"
          :size="AVATAR_SIZE"
        />
        <span class="author-name">{{ recipe.author.displayName }}</span>
      </span>
      <span v-if="own && recipe.copiedFrom" class="copied">
        {{ t('recipes.tile.copiedFrom', { name: recipe.copiedFrom.authorName }) }}
      </span>
      <span v-if="recipe.durationMinutes !== null" class="duration">
        <BaseIcon name="clock" :size="15" :stroke-width="2.75" />
        <span class="sr-only">{{ t('recipes.read.duration') }}</span>
        {{ durationText(recipe.durationMinutes) }}
      </span>
      <!-- The whole site, also a long one: cut short it could pass for another. -->
      <a v-if="source" class="source" :href="source.href" target="_blank" rel="noopener noreferrer">
        <BaseIcon name="link" :size="15" :stroke-width="2.75" />
        <span>
          {{ t('recipes.read.source') }} <span class="site">{{ source.site }}</span>
          <span class="sr-only">{{ ` ${t('recipes.read.newTab')}` }}</span>
        </span>
      </a>
    </div>
    <ul v-if="tags.length > 0" class="tags" :aria-label="t('recipes.read.tags')">
      <li v-for="tag in tags" :key="`${tag.key}.${tag.value}`" class="pill tag">
        {{ t(`recipes.tags.${tag.key}.${tag.value}`) }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.facts {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0 var(--space-1);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
}

.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) 0.625rem;
}

.pill {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  min-height: 1.75rem;
  box-sizing: border-box;
  /* Half the height: a pill, and still a calm shape on two lines. */
  border-radius: 0.875rem;
}

.pill svg {
  flex: none;
}

.visibility {
  gap: 5px;
  padding: 0 0.625rem 0 var(--space-2);
  border: var(--border-width-sm) solid var(--color-on-accent);
  color: var(--color-on-accent);
}

/* The colors of the marks on the tiles (RecipeMarks). */
.visibility--private {
  border-color: var(--color-border);
  background: var(--color-muted-bg);
  color: var(--color-text);
}

.visibility--households {
  background: var(--color-accent-sky);
}

.visibility--public {
  background: var(--color-accent-sun);
}

.author {
  gap: var(--space-1-5);
  padding: 0 0.6875rem 0 var(--space-1);
  background: var(--color-surface);
}

.author-name,
.copied {
  min-width: 0;
  overflow-wrap: anywhere;
}

.duration {
  /* The reference of its hidden label, which would widen the page else. */
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-muted);
}

.source {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 1.75rem;
  color: var(--color-text-muted);
  text-decoration: none;
}

/* As high as a finger needs, without moving the lines apart. */
.source::after {
  content: '';
  position: absolute;
  inset: calc((1.75rem - var(--size-touch)) / 2) 0;
}

.source svg {
  flex: none;
}

.site {
  color: var(--color-text);
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.tag {
  padding: 0 0.6875rem;
  background: var(--color-tag-bg);
  font-weight: var(--font-weight-bold);
  overflow-wrap: anywhere;
}
</style>
