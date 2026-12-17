<script setup lang="ts">
import BaseSyncButton from '@/components/base/BaseSyncButton.vue'
import { useItemsStore } from '@/stores/items'
import { useSyncStore } from '@/stores/sync'

/**
 * The sync cloud with the live connection and outbox state; nothing while
 * signed out. pendingCount counts the outbox of every household, which is
 * why the pop-up names none.
 */
const sync = useSyncStore()
const items = useItemsStore()
</script>

<template>
  <BaseSyncButton
    v-if="sync.indicator !== 'hidden'"
    :state="sync.indicator"
    :pending-count="items.pendingCount"
  />
</template>
