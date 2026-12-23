<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import ItemRowBody from '@/components/list/ItemRowBody.vue'
import SortGoal from '@/components/list/SortGoal.vue'
import SortGrip from '@/components/list/SortGrip.vue'
import { useQuantityText } from '@/composables/useQuantityText'
import type { SortLift } from '@/composables/useSortDrag'
import type { ItemCategory } from '@/services/itemCategory/categories'
import type { RecipeOrigin } from '@/services/recipeOrigin'
import type { Item } from '@/types/api'

const AVATAR_SIZE = 26
const AVATAR_SIZE_DONE = 22
const AVATAR_SIZE_SELECTABLE = 28

// person: who added the item (open) or checked it (done); null if that
// person left the household or deleted their account.
// recent: another member just changed the item; name is null if that member
// is not (yet) among the known members. Only open items show it.
// editing: its form is open in the card next to the list (large screens).
// pending: this item has an unsynced change in the outbox (shown on open items).
// opensDialog: false when the edit button opens that card, not a dialog.
// selectable: the list column on a large screen. The checkbox is a button of
// its own that checks the item off, and the rest of the row opens its form
// in the card (design "markt2-kontext-*"). Otherwise the row checks off and a
// pencil or dots button opens the form.
// sortable: the row is in the open items of the list and gets a grip at the
// left to sort it (issue #140); done items never do. The <li> then carries
// data-sort-id for the list's sort handlers (useSortKeyboard, useSortDrag).
// shown: the user asked where this new item is ("Zeigen", useAddedItem), so the
// row is tinted for a moment.
// lift: the row is being dragged (useSortDrag). The list sets the transforms
// as style.
// goal: the other group the dragged row would land in, which a tag names.
// origin: the recipe the item comes from (useRecipeOrigins); only open items
// show it.
const props = withDefaults(
  defineProps<{
    item: Item
    person: { name: string; avatarUrl: string | null } | null
    recent?: { name: string | null } | null
    editing?: boolean
    pending?: boolean
    opensDialog?: boolean
    selectable?: boolean
    sortable?: boolean
    shown?: boolean
    lift?: SortLift | null
    goal?: ItemCategory | null
    origin?: RecipeOrigin | null
  }>(),
  {
    recent: null,
    editing: false,
    pending: false,
    opensDialog: true,
    selectable: false,
    sortable: false,
    shown: false,
    lift: null,
    goal: null,
    origin: null,
  },
)
// edit: only open items offer it (design "markt2-liste"); a done item comes
// back with a tap first.
defineEmits<{ toggle: []; edit: [] }>()

const { t } = useI18n()
const quantityText = useQuantityText()

const quantity = computed(() => quantityText(props.item))
const done = computed(() => props.item.checked)
// Only open items show a recent change.
const recentShown = computed(() => props.recent !== null && !done.value)
const recentName = computed(() => (recentShown.value ? (props.recent?.name ?? null) : null))
const editingShown = computed(() => props.editing && !done.value)
const originShown = computed(() => (done.value ? null : props.origin))
// Says nothing while the name may still come.
const originText = computed(() => {
  const origin = originShown.value
  if (!origin || origin.pending) return null
  return origin.title === null
    ? t('list.row.fromUnknownRecipe')
    : t('list.row.fromRecipe', { name: origin.title })
})
const pendingShown = computed(() => props.pending && !done.value)
// A done item comes back with a tap first, so it keeps the plain row.
const selectableShown = computed(() => props.selectable && !done.value)
// Only open items are sorted.
const sortableShown = computed(() => props.sortable && !done.value)
const lifted = computed(() => sortableShown.value && props.lift !== null)
const avatarSize = computed(() => {
  if (selectableShown.value) return AVATAR_SIZE_SELECTABLE
  return done.value ? AVATAR_SIZE_DONE : AVATAR_SIZE
})

// What a screen reader says: everything the eye sees on the row has to be in
// the label of its button.
const details = computed(() => {
  const parts = [props.item.name, quantity.value, done.value ? null : props.item.note]
  const by = props.person
    ? t(done.value ? 'list.row.checkedBy' : 'list.row.addedBy', { name: props.person.name })
    : null
  const recent = recentShown.value
    ? recentName.value
      ? t('list.row.justChangedBy', { name: recentName.value })
      : t('list.row.justChangedByAnon')
    : null
  const editing = editingShown.value ? t('list.row.editingLabel') : null
  const pending = pendingShown.value ? t('list.row.pendingLabel') : null
  return [...parts, originText.value, by, recent, editing, pending].filter(Boolean).join(', ')
})
const label = computed(
  () => `${details.value} – ${t(done.value ? 'list.row.uncheck' : 'list.row.check')}`,
)
const openLabel = computed(() => t('list.row.openLabel', { details: details.value }))

// The button that says everything about the item.
const mainButton = ref<HTMLButtonElement | null>(null)
defineExpose({ focus: (options?: FocusOptions) => mainButton.value?.focus(options) })
</script>

<template>
  <li
    :data-sort-id="sortableShown ? item.id : undefined"
    :class="[
      'row',
      {
        'row--done': done,
        'row--recent': recentShown,
        'row--editing': editingShown,
        'row--selectable': selectableShown,
        'row--sortable': sortableShown,
        'row--shown': shown,
        'row--lifted': lifted,
      },
    ]"
  >
    <SortGrip v-if="sortableShown" :name="item.name" :lifted="lifted" />
    <SortGoal v-if="goal && lifted" :category="goal" />
    <template v-if="selectableShown">
      <button
        type="button"
        class="check"
        :aria-label="t('list.row.checkItem', { name: item.name })"
        @click="$emit('toggle')"
      >
        <span class="box" aria-hidden="true" />
      </button>
      <button
        ref="mainButton"
        type="button"
        class="open"
        :aria-label="openLabel"
        @click="$emit('edit')"
      >
        <ItemRowBody
          :item="item"
          :quantity="quantity"
          :person="person"
          :recent-name="recentName"
          :recent-shown="recentShown"
          :pending="pendingShown"
          :done="done"
          :avatar-size="avatarSize"
          :origin="originShown"
        />
        <BaseIcon class="chevron" name="chevronRight" :size="20" :stroke-width="2.5" />
      </button>
    </template>
    <template v-else>
      <button
        ref="mainButton"
        type="button"
        class="toggle"
        :aria-label="label"
        @click="$emit('toggle')"
      >
        <span class="box" aria-hidden="true">
          <BaseIcon v-if="done" class="mark" name="check" :size="16" :stroke-width="3.5" />
        </span>
        <ItemRowBody
          :item="item"
          :quantity="quantity"
          :person="person"
          :recent-name="recentName"
          :recent-shown="recentShown"
          :pending="pendingShown"
          :done="done"
          :avatar-size="avatarSize"
          :origin="originShown"
        />
      </button>
      <button
        v-if="!done"
        type="button"
        class="edit"
        :aria-label="t('list.row.edit', { name: item.name })"
        :title="t('list.row.editHint')"
        :aria-haspopup="opensDialog ? 'dialog' : undefined"
        @click="$emit('edit')"
      >
        <!-- The phone shows dots, the desktop a pencil (design). -->
        <BaseIcon class="edit-phone" name="ellipsis" :size="22" />
        <BaseIcon class="edit-desktop" name="pencil" :size="20" />
      </button>
    </template>
  </li>
</template>

<style scoped>
.row {
  /* ItemRowBody puts the quantity under the name when the row is narrow. */
  container: item-row / inline-size;
  position: relative;
  display: flex;
  align-items: center;
  border-radius: var(--radius-md);
  background: var(--color-surface);
  /* The highlight of a recent change fades out instead of vanishing. While
     sorting, the list sets --sort-move for the transforms (useSortDrag). */
  transition:
    background-color 0.4s ease-out,
    box-shadow 0.4s ease-out,
    margin 0.4s ease-out,
    transform var(--sort-move, 0s) ease-out;
}

/* Looked for with "Zeigen" (design "kat-neu-gezeigt"). */
.row--shown {
  background: var(--color-recent-bg);
}

/* Another member just changed it: lifted out of the list with a ring. */
.row--recent {
  z-index: 1;
  margin-block: var(--space-1-5);
  background: var(--color-recent-bg);
  box-shadow: var(--shadow-recent);
}

/* Its form is open in the card: light background and an orange ring that
   fills the gap between the rows. A recent change of someone else wins, as
   in the design. */
.row--editing:not(.row--recent) {
  z-index: 1;
  background: var(--color-row-selected-bg);
  box-shadow: var(--shadow-row-selected);
}

/* Dragged (issue #140, design "sortieren-ziehen"): an ink ring with a hard
   shadow below, above the rows it passes; also over the ring of an open
   form or a recent change. */
.row.row--lifted {
  z-index: 5;
  box-shadow: var(--shadow-lift);
  transition:
    box-shadow 0.15s ease-out,
    transform var(--sort-move, 0s) ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .row,
  .row.row--lifted {
    transition: none;
  }
}

.row--done {
  background: transparent;
}

.toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.625rem;
  /* Design "markt2-liste": tight on the right, where the edit button follows. */
  padding: 10px var(--space-1) 10px 14px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.edit {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  margin-right: var(--space-1-5);
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
}

@media (hover: hover) {
  .edit:hover {
    background: var(--color-bg);
  }
}

.edit-desktop {
  display: none;
}

@media (min-width: 48rem) {
  .edit {
    margin-right: var(--space-2);
  }

  .edit-phone {
    display: none;
  }

  .edit-desktop {
    display: block;
  }
}

/* The grip takes the place of the left padding (design "sortieren-ruhe"). */
.row--sortable .toggle {
  padding-left: 2px;
}

/* A narrow row, as with a large font on the phone: the button takes the whole
   row, with the name and the note in a line of their own below the box and
   the avatar (ItemRowBody), so the name wraps between words, not after every
   letter. The grip and the edit button lie over the first line of the button,
   at its corners; the text starts below them (0.5 + 1.75 + 0.5rem).
   Measured: at 16rem "Spaghetti" and "Passierte" stay whole at every font
   size. A 320px phone at 100 % (18.5rem) keeps the one line. */
@container item-row (width < 16rem) {
  .toggle {
    flex-wrap: wrap;
    row-gap: var(--space-2);
  }

  .toggle .box {
    margin-right: auto;
  }

  .row:not(.row--done) .toggle {
    column-gap: var(--space-1-5);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
  }

  /* The focus is drawn inside the row, as on the grip. */
  .row:not(.row--done) .toggle:focus-visible {
    outline-offset: calc(-1 * var(--border-width-lg));
  }

  .row .grip,
  .row .edit {
    position: absolute;
    top: 0;
    height: 2.75rem;
    margin: 0;
  }

  .row .grip {
    left: 0;
  }

  .row .edit {
    right: 0;
  }

  /* Room for the grip (2rem wide), less the padding of the button. */
  .row--sortable .box {
    margin-left: calc(2rem - var(--space-3));
  }
}

/* A finger resting on the row lifts it (useSortDrag): no text selection or
   callout then. Panning and pinch zoom stay with the browser; the lifted row
   stops the scroll by a non-passive touchmove on the list. */
.row--sortable .toggle,
.row--sortable .open {
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
  touch-action: manipulation;
}

.row--done .toggle {
  min-height: var(--size-touch);
  padding: var(--space-1) 14px;
}

.box {
  flex: none;
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.row--done .box {
  border-color: var(--color-success);
  background: var(--color-success);
  color: var(--color-on-success);
}

/* Grows with the font like the box, as in BaseCheckbox. */
.mark {
  width: 1rem;
  height: 1rem;
}

/* The list column on a large screen: the checkbox and the rest of the row are
   two buttons. */
.row--selectable {
  min-height: 3.875rem;
  padding: 0 var(--space-2);
}

/* The grip brings its own space at the left, so it stays close to the box. */
.row--selectable.row--sortable {
  padding-left: 0;
}

/* The box is 28px; the button around it is the 44px hit area. */
.check {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  cursor: pointer;
}

.open {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.625rem;
  padding: var(--space-1-5) var(--space-1) var(--space-1-5) var(--space-2);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.chevron {
  flex: none;
  color: var(--color-text-muted);
}

/* The focus is drawn inside the row, so it never sits on the orange ring. */
.open:focus-visible {
  outline-offset: calc(-1 * var(--border-width-lg));
}

@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .open {
    transition: transform var(--duration-lift) ease;
  }

  .open:hover {
    transform: translateY(-1px);
  }
}
</style>
