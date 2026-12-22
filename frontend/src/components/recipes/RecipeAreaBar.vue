<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocationQueryRaw } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import { useKeyboardOpen } from '@/composables/useKeyboardInset'

import { RECIPE_AREAS, recipeAreaLocation, type RecipeArea } from './recipeAreas'

// The areas of the recipes: Mine · Households · Saved · Discover. A nav of
// links (each area is an address, so no tabs); switching replaces the
// history entry. On the phone it is fixed at the bottom of the screen and
// steps aside while the on-screen keyboard is open; the page keeps
// --size-recipe-area-bar free below its content. From 48rem it stands in the
// flow above the grid, with the counts.
const props = withDefaults(
  defineProps<{
    current: RecipeArea
    /**
     * The other query values every entry keeps (e.g. the filters); what is
     * left out is dropped. The bar sets `area` itself.
     */
    query?: LocationQueryRaw
    /** Areas that cannot load right now (offline): dimmed, still links. */
    unreachable?: readonly RecipeArea[]
    /** Shown from 48rem on; an area without a count shows none. */
    counts?: Partial<Record<RecipeArea, number>>
  }>(),
  { query: () => ({}), unreachable: () => [], counts: () => ({}) },
)

const ICON: Record<RecipeArea, IconName> = { mine: 'user', households: 'home', saved: 'bookmark' }
const ICON_SIZE = 22

const { t } = useI18n()
const keyboardOpen = useKeyboardOpen()
const offlineId = useId()
const soonId = useId()

const isUnreachable = (area: RecipeArea) => props.unreachable.includes(area)
</script>

<template>
  <nav
    class="area-bar"
    :class="{ 'area-bar--keyboard': keyboardOpen }"
    :aria-label="t('recipes.area.label')"
  >
    <ul class="entries">
      <li v-for="area in RECIPE_AREAS" :key="area">
        <!-- custom: RouterLink would mark all three "page", it ignores the query. -->
        <RouterLink
          v-slot="{ href, navigate }"
          :to="recipeAreaLocation(area, query)"
          replace
          custom
        >
          <a
            :href="href"
            class="entry press-inset"
            :class="{
              'entry--current': area === current,
              'entry--offline': isUnreachable(area) && area !== current,
            }"
            :aria-current="area === current ? 'page' : undefined"
            :aria-describedby="isUnreachable(area) ? offlineId : undefined"
            @click="navigate"
          >
            <BaseIcon class="icon" :name="ICON[area]" :size="ICON_SIZE" />
            <span class="word">{{ t(`recipes.area.${area}`) }}</span>
            <span v-if="counts[area] !== undefined" class="count">
              <span aria-hidden="true">{{ counts[area] }}</span>
              <span class="sr-only">{{
                t('recipes.area.count', { count: counts[area] }, counts[area]!)
              }}</span>
            </span>
          </a>
        </RouterLink>
      </li>
      <li>
        <!-- Locked until the public catalog comes: in view, focusable, not
             operable; the description says why. -->
        <span
          class="entry entry--locked"
          role="link"
          tabindex="0"
          aria-disabled="true"
          :aria-describedby="soonId"
        >
          <span class="head">
            <BaseIcon class="icon" name="compass" :size="ICON_SIZE" />
            <span class="soon" aria-hidden="true">{{ t('recipes.area.soon') }}</span>
          </span>
          <span class="word">{{ t('recipes.area.discover') }}</span>
        </span>
      </li>
    </ul>
    <span :id="offlineId" hidden>{{ t('recipes.area.offline') }}</span>
    <span :id="soonId" hidden>{{ t('recipes.area.soonHint') }}</span>
  </nav>
</template>

<style scoped>
/* Phone: fixed at the bottom over the content, which scrolls behind it
   (solid surface, sticker shadow). 12px from the edge, or the safe area if
   that is larger (home indicator). The margins and corners are in px: with a
   large font the words need that room, and corners that grow along would cut
   into the outer entries. */
.area-bar {
  position: fixed;
  left: 12px;
  right: 12px;
  bottom: max(12px, env(safe-area-inset-bottom));
  z-index: 5;
  padding: 4px;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 28px;
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker);
}

/* While a field has the on-screen keyboard (useKeyboardOpen, iOS and
   Android), the bar would cover half of what is left; it comes back when
   the keyboard closes. */
.area-bar--keyboard {
  display: none;
}

.entries {
  display: flex;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Equal columns, but none narrower than its word. */
.entries > li {
  flex: 1 1 0;
  min-width: min-content;
  display: flex;
}

.entry {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-height: var(--size-button-lg);
  padding: var(--space-1) 2px;
  box-sizing: border-box;
  border: var(--border-width-sm) solid transparent;
  border-radius: 20px;
  color: var(--color-text);
  font-size: 0.75rem;
  font-weight: var(--font-weight-heavy);
  line-height: var(--line-height-tight);
  text-align: center;
  text-decoration: none;
}

.entry--current {
  border-color: var(--color-border);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
}

@media (hover: hover) {
  .entry:not(.entry--current, .entry--locked):hover {
    background: var(--color-bg);
  }
}

.entry--offline,
.entry--locked {
  color: var(--color-text-muted);
}

.entry--locked {
  cursor: not-allowed;
}

.icon {
  flex: none;
}

/* The counts belong to the bar above the grid (desktop). */
.count {
  display: none;
}

/* "Soon": a small mark beside the compass, the pair centred in the entry.
   Beside it, not on it: the corner of the compass has no room for the mark
   at 390px. */
.head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  max-width: 100%;
}

.soon {
  padding: 0 0.3em;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-muted-bg);
  color: var(--color-text);
  font-size: 0.625rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.3;
  white-space: nowrap;
}

/* A narrow window, as with a large font on the phone (docs/design.md): the
   four words do not fit side by side, so two rows of two. 40 % and not half,
   so the gap fits too and a wide word can take room from its neighbour. The
   entries grow with their text; 56px as a fixed minimum keeps the two rows
   about as high as one row was. The reserved room is
   --size-recipe-area-bar. */
@media (width < 18rem) {
  .entries {
    flex-wrap: wrap;
  }

  .entries > li {
    flex-basis: 40%;
  }

  .entry {
    min-height: 56px;
  }

  /* About as high as the compass, so the words of a row stay in line. */
  .soon {
    line-height: 1;
  }
}

/* Desktop: the same bar in the flow above the grid, entries in a row with
   their counts; they wrap to more rows when it is narrow (200 %). */
@media (min-width: 48rem) {
  .area-bar,
  .area-bar--keyboard {
    position: static;
    display: block;
    padding: var(--space-1);
    border-radius: var(--radius-xl);
  }

  .entries {
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .entries > li {
    flex: 1 1 9.375rem;
    min-width: 0;
  }

  .entry {
    flex-direction: row;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-4);
    border-radius: var(--radius-lg);
    font-size: var(--font-size-md);
  }

  .word {
    max-width: 100%;
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .icon {
    width: var(--space-5);
    height: var(--space-5);
  }

  .count {
    display: inline;
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-bold);
    font-variant-numeric: tabular-nums;
  }

  /* Icon, word, then the mark, as in a row without it. */
  .head {
    display: contents;
  }

  .soon {
    order: 1;
    font-size: var(--font-size-xs);
  }
}
</style>
