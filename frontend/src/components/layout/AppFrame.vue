<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import AppSidebar from '@/components/layout/AppSidebar.vue'
import CreateGroupDialog from '@/components/start/CreateGroupDialog.vue'
import { useAppFrameLayout } from '@/composables/useAppFrameLayout'
import type { Group, List } from '@/types/api'

// The frame of the start page and the list view. From 48rem on the sidebar
// stands left of the page; below, the page brings its own green header and
// the sidebar is hidden (display: none, so screen readers skip it too).
// bottomBar: the page keeps a bar at the bottom of the phone screen (the
// quick-add bar of the list view), so AppToasts moves above it.
// pinnedListId: the list pinned in the context column, marked in the sidebar.
// section: the open area outside the households (the recipes), current in the
// sidebar.
const props = defineProps<{
  groupId?: string
  listId?: string
  section?: 'recipes'
  pinnedListId?: string
  bottomBar?: boolean
}>()
const emit = defineEmits<{ listActions: [list: List] }>()

useAppFrameLayout(() => props.bottomBar ?? false)

const router = useRouter()
const createOpen = ref(false)

function openCreated(group: Group) {
  return router.push({ name: 'group', params: { groupId: group.id } })
}
</script>

<template>
  <div class="frame">
    <div class="side">
      <AppSidebar
        class="sidebar"
        :group-id="groupId"
        :list-id="listId"
        :section="section"
        :pinned-list-id="pinnedListId"
        @create="createOpen = true"
        @list-actions="emit('listActions', $event)"
      />
    </div>
    <div class="page">
      <slot />
    </div>
    <CreateGroupDialog v-model:open="createOpen" @created="openCreated" />
  </div>
</template>

<style scoped>
.side {
  display: none;
}

@media (min-width: 48rem) {
  .frame {
    display: flex;
    align-items: flex-start;
  }

  /* Stays in view while the page scrolls; scrolls itself if it is taller
     than the window. */
  .side {
    position: sticky;
    top: 0;
    flex: none;
    display: flex;
    width: var(--size-sidebar);
    height: 100vh;
    height: 100dvh;
    box-sizing: border-box;
    padding: var(--space-4);
    padding-top: calc(var(--space-4) + env(safe-area-inset-top));
  }

  .sidebar {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
  }

  .page {
    flex: 1;
    min-width: 0;
  }
}
</style>
