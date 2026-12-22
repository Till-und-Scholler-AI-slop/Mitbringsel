<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { Item } from '@/types/api'

// What an item row shows besides its checkbox: name, note, tags, quantity and
// person. The parent wraps it in the button that toggles or opens the item, so
// the root is `display: contents` and its children lay out in that button.
// recentShown/recentName/pending are already resolved by the parent
// (they only apply to open items).
//
// The quantity of an open item sits on the right as a column while the row
// is wide; in a narrow row (the phone) it moves under the name, before the
// note, so the name gets the whole width and does not break inside a word
// (design "zeile-a", variant A). The row (ItemRow) is the container
// `item-row`; both places are rendered and CSS shows one. A done item keeps
// it on the right.
const props = defineProps<{
  item: Item
  quantity: string | null
  person: { name: string; avatarUrl: string | null } | null
  recentName: string | null
  recentShown: boolean
  pending: boolean
  done: boolean
  avatarSize: number
}>()

const { t } = useI18n()

const quantityBelow = computed(() => props.quantity !== null && !props.done)
const noteShown = computed(() => Boolean(props.item.note) && !props.done)
</script>

<template>
  <span :class="['body', { 'body--done': done }]">
    <span class="text">
      <span class="name-row">
        <span class="name" lang="de">{{ item.name }}</span>
        <span
          v-if="pending"
          class="pending"
          role="img"
          :aria-label="t('list.row.pending')"
          :title="t('list.row.pending')"
        >
          <BaseIcon name="clock" :size="16" />
        </span>
      </span>
      <span v-if="quantityBelow || noteShown" class="sub">
        <span v-if="quantityBelow" class="quantity quantity--below">{{ quantity }}</span>
        <span v-if="noteShown" class="note">{{ item.note }}</span>
      </span>
      <!-- Only the name gets cut off when it is too long, so "just changed"
         always stays visible; the title shows the whole text. A narrow row
         (large font) wraps it instead. -->
      <span v-if="recentShown" class="tags">
        <i18n-t
          v-if="recentName"
          keypath="list.row.justChanged"
          tag="span"
          class="recent"
          :title="t('list.row.justChanged', { name: recentName })"
        >
          <template #name>
            <span class="recent-name">{{ recentName }}</span>
          </template>
        </i18n-t>
        <span v-else-if="recentShown" class="recent">{{ t('list.row.justChangedAnon') }}</span>
      </span>
    </span>
    <span v-if="quantity" class="quantity quantity--side">{{ quantity }}</span>
    <BaseAvatar
      v-if="person"
      class="person"
      :name="person.name"
      :src="person.avatarUrl"
      :size="avatarSize"
    />
  </span>
</template>

<style scoped>
.body {
  display: contents;
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.name-row {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-width: 0;
  max-width: 100%;
}

.pending {
  flex: none;
  display: inline-flex;
  color: var(--color-pending-icon);
}

.name {
  min-width: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: 1.3;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.body--done .name {
  color: var(--color-done-text);
  font-size: 1.0625rem;
  line-height: 1.375rem;
  font-weight: var(--font-weight-semibold);
  text-decoration: line-through;
  text-decoration-thickness: 2px;
}

.sub {
  max-width: 100%;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.25rem;
  overflow-wrap: anywhere;
  /* Keeps a single word from ending up alone on the last line of the note.
     Firefox ignores it and wraps as before. */
  text-wrap: pretty;
}

/* A flex row, so the name alone can shrink; pre keeps the spaces around
   the name, which a flex item would drop at its edges. */
.recent {
  display: flex;
  max-width: 100%;
  padding: 2px var(--space-2);
  border-radius: var(--radius-full);
  background: var(--color-accent-tomato);
  color: var(--color-on-accent);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: var(--font-weight-heavy);
  white-space: pre;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  min-width: 0;
  max-width: 100%;
}

.recent-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.quantity {
  flex: none;
  padding: 3px 10px;
  border: var(--border-width-sm) solid var(--color-qty-border);
  border-radius: var(--radius-full);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Under the name, in the line of the note: smaller, and the note flows on
   after it. */
.quantity--below {
  display: inline-block;
  margin-right: var(--space-1);
  padding: 1px var(--space-2);
  font-size: 0.8125rem;
  line-height: 1rem;
  vertical-align: 1px;
}

/* Narrow row: the quantity of an open item is under the name. */
.body:not(.body--done) .quantity--side {
  display: none;
}

/* Wide enough for name and quantity side by side: the quantity is a column
   on the right again (desktop). Measured: from a 464px row on, none of the
   long names of the design ("Frühlingszwiebeln", "Toilettenpapier", …)
   breaks inside a word next to "2 Packungen"; 512px leaves room for the
   pending clock. The list column at 1280px (442px) stays narrow. */
@container item-row (min-width: 32rem) {
  .quantity--below {
    display: none;
  }

  .body:not(.body--done) .quantity--side {
    display: block;
  }
}

/* A narrow row (ItemRow wraps its line there): the name and the note take
   the whole width below the box, the quantity and the avatar. */
@container item-row (width < 16rem) {
  .text {
    order: 1;
    flex-basis: 100%;
  }

  /* The edit button of an open item (2.75rem wide) lies right of the avatar,
     over the padding of the row's button (ItemRow). */
  .body:not(.body--done) .person {
    margin-right: calc(2.75rem - var(--space-3));
  }

  /* A long quantity ("99.999 Packungen") may wrap so the chip stays in its
     column. */
  .quantity--below {
    max-width: 100%;
    white-space: normal;
  }

  /* The label of a recent change wraps, with the whole name, instead of
     running out of its frame. The corners are those of a single line, so one
     that fits looks as it does in a wide row. */
  .recent {
    display: block;
    border-radius: calc(0.5rem + 2px);
    white-space: normal;
    overflow-wrap: anywhere;
  }
}

.body--done .quantity {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-done-text);
  font-weight: var(--font-weight-bold);
}
</style>
