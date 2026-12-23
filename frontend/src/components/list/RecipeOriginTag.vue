<script setup lang="ts">
import BaseIcon from '@/components/base/BaseIcon.vue'

// The recipe an open item comes from, in the second line of its row (design
// "rezept-b-*"): a chef's hat and the name, cut off with "…" when it is long.
// Not a link: the whole row checks the item off, the recipe opens from the
// item form. Hidden from screen readers, as the hat says nothing to them: the
// row has the words for them.
//
// One element and no texts of its own, because a list may have hundreds.
// The line around it is a flex row that may wrap; there it moves to a line of
// its own rather than getting narrower than 5.5rem.
//
// pending: the name may still come, just after a start. The tag then keeps
// its place unseen, so no row changes its height when the names are there.
defineProps<{ name: string; pending?: boolean }>()
</script>

<template>
  <span :class="['origin', { 'origin--pending': pending }]" aria-hidden="true" :title="name"
    ><BaseIcon class="origin-icon" name="chefHat" :size="15" :stroke-width="2.25" />{{ name }}</span
  >
</template>

<style scoped>
/* A block, not a flex row, so the name itself ends in "…". */
.origin {
  position: relative;
  flex: 1 1 5.5rem;
  min-width: 0;
  box-sizing: border-box;
  padding-left: calc(1.07em + 0.25rem);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.origin--pending {
  visibility: hidden;
}

/* 15px beside the 14px text of the row; grows with the font. */
.origin-icon {
  position: absolute;
  top: 0.14em;
  left: 0;
  width: 1.07em;
  height: 1.07em;
}

/* The narrow row of ItemRow (large font on the phone): two lines at most. */
@container item-row (width < 16rem) {
  .origin {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    white-space: normal;
    overflow-wrap: anywhere;
    hyphens: auto;
  }
}
</style>
