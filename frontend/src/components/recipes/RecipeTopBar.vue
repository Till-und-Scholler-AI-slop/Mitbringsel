<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, type RouteLocationRaw } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useInBackground } from '@/composables/useBackgroundScope'
import { useViewportChange } from '@/composables/useViewportChange'
import { backOrReplace, entryBefore } from '@/router/historyNav'
import { useListsStore } from '@/stores/lists'

// The top of the recipe view (boards "rezepte-ansicht-d-*"): the way back
// and, in the slot, what one can do with the recipe, as round buttons that
// stay while the page scrolls. Once the title is gone behind them, a green
// bar with the title appears. It repeats the h1 of the page, so screen
// readers skip it. On the desktop only the way back is here, with its word,
// and it scrolls with the page; the page passes no title element then.
const props = defineProps<{
  title: string
  /** The element that shows the title on the page; null without one: no bar. */
  titleElement: HTMLElement | null
  /** Whether the page shows a photo, which the buttons may stand on. */
  photo?: boolean
}>()

const { t } = useI18n()
const router = useRouter()
const top = ref<HTMLElement | null>(null)
const titleGone = ref(false)

function update() {
  titleGone.value =
    props.titleElement !== null &&
    top.value !== null &&
    props.titleElement.getBoundingClientRect().bottom < top.value.getBoundingClientRect().bottom
}

watch(() => props.titleElement, update, { flush: 'post' })
useViewportChange(update, () => [props.titleElement])

interface WayBack {
  to: RouteLocationRaw
  /** The shopping list one came from; null: it leads to the recipes. */
  listId: string | null
}

// The way back (#443): to the area one came from, with its search and filter,
// if the recipes are the entry before, or to the shopping list (from the form
// of an item, #527); else (opened by its address, from another page, a copy
// after its original) to "Meine". A link with that address, so a new tab
// opens the same page.
const back = shallowRef(wayBack())
// A second tap before the browser has gone back must not go back twice.
let goingBack = false

function wayBack(): WayBack {
  const list = entryBefore(router, 'list')
  if (list) return { to: list, listId: String(router.resolve(list).params.listId) }
  return { to: entryBefore(router, 'recipes') ?? { name: 'recipes' }, listId: null }
}

// Its label and, on the desktop, its word. After a reload the lists load only
// once the app is connected; until then it says "Liste".
const lists = useListsStore()
const backTexts = computed(() => {
  const { listId } = back.value
  if (listId === null) return { label: t('recipes.read.back'), word: t('recipes.title') }
  const name = lists.byId(listId)?.name
  return name === undefined
    ? { label: t('recipes.read.backToSomeList'), word: t('recipes.read.list') }
    : { label: t('recipes.read.backToList', { list: name }), word: name }
})

// The page stays for another recipe, whose entry before is another one. Not
// useRoute(): the page may stay behind a window (App.vue). There the entry
// before is the one of the window, so the way back stays as it was.
const inBackground = useInBackground()
watch(router.currentRoute, () => {
  if (!inBackground.value) back.value = wayBack()
  goingBack = false
})

function goBack() {
  if (goingBack) return
  goingBack = true
  void backOrReplace(router, back.value.to)
}
</script>

<template>
  <header ref="top" :class="['top', { 'top--bar': titleGone, 'top--photo': photo }]">
    <!-- exact: with a modifier key the browser opens the link itself. -->
    <a
      class="back press-sticker"
      :href="router.resolve(back.to).href"
      :aria-label="backTexts.label"
      @click.exact.prevent="goBack"
    >
      <BaseIcon name="arrowLeft" :size="20" :stroke-width="2.75" />
      <span class="word">{{ backTexts.word }}</span>
    </a>
    <span class="title" aria-hidden="true">{{ title }}</span>
    <div class="actions"><slot /></div>
  </header>
</template>

<style scoped>
/* Without the green bar only its buttons take a press: beside them one sees
   and taps the page. */
.top {
  /* The buttons grow with the font, but three of them always fit beside
     each other (320px at 200 %); never below 44px there. */
  --size-button-sm: min(2.75rem, 17vw);

  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: calc(0.625rem + env(safe-area-inset-top)) var(--space-3) var(--space-3);
  pointer-events: none;
}

/* The green bar hides the page, so no press goes through to it. */
.top--bar {
  pointer-events: auto;
}

/* The green bar, behind the buttons and the title. */
.top::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0 0 2px;
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
}

.top::before,
.title {
  opacity: 0;
  transform: translateY(-8px);
  transition:
    opacity var(--duration-lift),
    transform var(--duration-lift);
}

.top--bar::before,
.top--bar .title {
  opacity: 1;
  transform: none;
}

.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--color-on-brand);
  font-size: 1.1875rem;
  font-weight: var(--font-weight-display);
  line-height: 1.5rem;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  flex: none;
  display: flex;
  gap: var(--space-2);
}

.back,
.actions {
  pointer-events: auto;
}

/* White with an ink edge in both themes, as they also stand on the picture. */
.back {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
}

.word {
  display: none;
}

/* A photo can have any color, blue too: a dark ring with a white one inside
   it shows on each. Not in the menu, which has its own surface. */
@media (width < 48rem) {
  .top--photo:not(.top--bar) :deep(:is(a, button):not([role='menuitem']):focus-visible) {
    outline-color: var(--color-on-accent);
    box-shadow: 0 0 0 var(--border-width-lg) var(--color-accent-white);
  }
}

/* On the green bar the blue ring would hardly show. */
.top--bar :deep(:is(a, button):focus-visible) {
  outline-color: var(--color-on-brand);
}

/* A window low for its font size (large fonts, a phone held sideways): the
   top scrolls with the page, as in the recipe editor. */
@media (max-height: 32rem) {
  .top {
    /* Not static: a message of the actions hangs from it (RecipeSaveButton). */
    position: relative;
  }

  .top::before {
    display: none;
  }

  .title {
    visibility: hidden;
  }
}

/* Next to the sidebar: "← Rezepte" as plain text above the picture (board
   "rezepte-ansicht-d-desktop"). */
@media (min-width: 48rem) {
  .top {
    position: static;
    padding: calc(var(--space-7) + env(safe-area-inset-top)) var(--space-8) 0.875rem;
  }

  .top::before,
  .title {
    display: none;
  }

  .back {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: auto;
    height: auto;
    min-height: var(--size-button-sm);
    /* The press moves it, but there is no shadow to sink onto. */
    padding: 0 var(--space-1) 0 0;
    border: 0;
    background: none;
    color: var(--color-text);
    box-shadow: none;
    font-weight: var(--font-weight-heavy);
    text-decoration: none;
  }

  .word {
    display: inline;
    overflow-wrap: anywhere;
  }
}

@media (prefers-reduced-motion: reduce) {
  .top::before,
  .title {
    transform: none;
    transition: none;
  }
}
</style>
