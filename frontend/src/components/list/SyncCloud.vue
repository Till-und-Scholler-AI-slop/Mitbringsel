<script setup lang="ts">
import BaseSyncButton from '@/components/base/BaseSyncButton.vue'
import { useItemsStore } from '@/stores/items'
import { useSyncStore } from '@/stores/sync'

/**
 * The sync cloud with the live connection and outbox state; nothing while
 * signed out. pendingCount counts the outbox of every household, which is
 * why the pop-up names none. heldCount tells the status line which of them
 * only wait for an undo.
 *
 * `open` (the pop-up) passes through, so the list header can close it when
 * the household menu opens.
 */
const open = defineModel<boolean>('open', { default: false })
const sync = useSyncStore()
const items = useItemsStore()
</script>

<template>
  <BaseSyncButton
    v-if="sync.indicator !== 'hidden'"
    v-model:open="open"
    :state="sync.indicator"
    :pending-count="items.pendingCount"
    :held-count="items.heldCount"
  />
</template>
