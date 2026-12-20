<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import type { CollectionEntry } from '@/services/recipeCollection'
import type { RecipeVisibility } from '@/types/api'

// The marks under a recipe tile (boards "rezepte-bereich3-meine" and
// "-sortieren"): who sees an own recipe ("Privat", "Haushalte",
// "Öffentlich"), or "Entwurf" for a draft instead, and "nach Sophie" for an
// own copy; who wrote someone else's recipe (avatar and name). A saved
// recipe gets the bookmark, drawn on the top corner of the cover: it is
// placed against the tile (RecipeTile, position: relative) and named
// "saved" for screen readers, after the title.
const props = defineProps<{
  entry: Pick<CollectionEntry, 'mine' | 'draft' | 'visibility' | 'copiedFrom' | 'author' | 'saved'>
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
const AVATAR_SIZE = 20
const BOOKMARK_SIZE = 15

const mark = computed<Mark | null>(() => {
  if (props.entry.draft) return { kind: 'draft', icon: ICON.draft }
  // Who sees it is only said of an own recipe.
  if (!props.entry.mine) return null
  return { kind: props.entry.visibility, icon: ICON[props.entry.visibility] }
})

// The author is only said of someone else's recipe.
const author = computed(() => (props.entry.mine ? null : props.entry.author))
</script>

<template>
  <span v-if="mark || author || entry.copiedFrom" class="marks">
    <span v-if="author" class="author">
      <BaseAvatar :name="author.displayName" :src="author.avatarUrl" :size="AVATAR_SIZE" />
      <span class="author-name">{{ author.displayName }}</span>
    </span>
    <span v-if="mark" class="mark" :class="`mark--${mark.kind}`">
      <BaseIcon :name="mark.icon" :size="ICON_SIZE" :stroke-width="2.75" />
      {{ t(`recipes.tile.${mark.kind}`) }}
    </span>
    <span v-if="entry.copiedFrom" class="copied">
      {{ t('recipes.tile.copiedFrom', { name: entry.copiedFrom }) }}
    </span>
  </span>
  <span v-if="entry.saved" class="bookmark">
    <svg
      xmlns="http://www.w3.org/2000/svg"
      :width="BOOKMARK_SIZE"
      :height="BOOKMARK_SIZE"
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      stroke-width="2.5"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
    </svg>
    <span class="sr-only">{{ t('recipes.tile.saved') }}</span>
  </span>
</template>

<style scoped>
/* Never wider than the tile: a long author name has to end in "…". */
.marks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1-5);
  max-width: 100%;
  min-width: 0;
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

/* Someone else's recipe: avatar and name on a plain pill; a long name ends
   in "…" on one line, so the mark never takes a second line. */
.author {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  max-width: 100%;
  min-height: 26px;
  box-sizing: border-box;
  padding: 0 9px 0 3px;
  border-radius: var(--radius-full);
  background: var(--color-surface);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1rem;
}

.author-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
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

/* On the top corner of the cover, inside its frame; the tile stays one
   link, so a tap on the bookmark opens the recipe too. */
.bookmark {
  position: absolute;
  top: calc(7px + var(--border-width-md));
  right: calc(7px + var(--border-width-md));
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  pointer-events: none;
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
