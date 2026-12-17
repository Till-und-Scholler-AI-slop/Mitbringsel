<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'

import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import HouseholdMenuContent from '@/components/household-menu/HouseholdMenuContent.vue'
import HouseholdMenuHouse from '@/components/household-menu/HouseholdMenuHouse.vue'
import { useViewerLine } from '@/components/household-menu/useViewerLine'
import RenameGroupDialog from '@/components/settings/RenameGroupDialog.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'
import type { Group } from '@/types/api'

/**
 * The household name in the head of the list view. A press opens the
 * household menu about this household only (HouseholdMenuContent): a sheet
 * from the bottom on the phone, a popover below the name from 48rem on.
 * Switching households is not in here: the start page (phone) and the
 * sidebar (desktop) do that.
 *
 * The sheet is a modal BaseDialog (focus trap, Escape, close button, scrim).
 * The popover is not modal: Tab goes on through the page, Escape or a press
 * next to it closes it.
 *
 * `open` is a model, so the list header can close the sync pop-up when the
 * menu opens and the other way round.
 */
const props = defineProps<{ group: Group }>()
const open = defineModel<boolean>('open', { default: false })

const desktop = useMediaQuery('(min-width: 48rem)')
const root = useTemplateRef<HTMLElement>('root')
const toggle = useTemplateRef<HTMLButtonElement>('toggle')
const popover = useTemplateRef<HTMLElement>('popover')
const menuId = useId()
const titleId = useId()
const viewerLine = useViewerLine(() => props.group)
const renameOpen = ref(false)

// The sheet is the menu below 48rem; BaseDialog reports every way of
// closing through it.
const sheetOpen = computed({
  get: () => open.value && !desktop.value,
  set: (value: boolean) => {
    open.value = value
  },
})
const popoverOpen = computed(() => open.value && desktop.value)

function close() {
  open.value = false
}

// A sheet that turns into a popover (or back) would lose its place, and a
// menu about another household would show the wrong one: close it.
watch(desktop, close)
watch(
  () => props.group.id,
  () => {
    close()
    renameOpen.value = false
  },
)

// Only one sheet at a time: the menu closes first, then the rename dialog
// opens. Focus goes to the name first, so it returns there afterwards
// (the closed sheet hands it back to the name by itself).
async function startRename() {
  close()
  await nextTick()
  toggle.value?.focus()
  renameOpen.value = true
}

// Focus goes back to the name only when it was in the menu or nowhere
// (body), so a press on e.g. an input elsewhere keeps its focus.
function closeAndRefocus() {
  const active = document.activeElement
  const focusHere = !active || active === document.body || !!root.value?.contains(active)
  close()
  if (focusHere) toggle.value?.focus()
}

// The popover's Escape; the sheet handles its own. An Escape another
// component already handled (defaultPrevented) is left alone.
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  closeAndRefocus()
}

// A press anywhere outside closes the popover, without a scrim: the press
// still reaches what is below, like in ProfileMenu.
function onPointerDown(event: PointerEvent) {
  if (event.target instanceof Node && !root.value?.contains(event.target)) {
    closeAndRefocus()
  }
}

// Like a disclosure: when focus leaves name and popover for an element
// outside (e.g. by Tab), the popover closes.
function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget
  if (popoverOpen.value && next instanceof Node && !root.value?.contains(next)) close()
}

// Listen on the document only while the popover is open.
function listen(on: boolean) {
  if (on) {
    document.addEventListener('keydown', onKeydown)
    document.addEventListener('pointerdown', onPointerDown)
  } else {
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('pointerdown', onPointerDown)
  }
}

watch(popoverOpen, async (isOpen) => {
  listen(isOpen)
  if (!isOpen) return
  // On opening, focus goes to the first control in the popover.
  await nextTick()
  const first = popover.value?.querySelector<HTMLElement>('a[href], button:not(:disabled)')
  ;(first ?? popover.value)?.focus()
})
onBeforeUnmount(() => listen(false))
</script>

<template>
  <div ref="root" class="household-menu" @focusout="onFocusOut">
    <button
      ref="toggle"
      type="button"
      class="toggle"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      @click="open = !open"
    >
      <span class="name">{{ group.name }}</span>
      <BaseIcon :name="open ? 'chevronUp' : 'chevronDown'" :size="20" :stroke-width="2.75" />
    </button>

    <div
      v-if="popoverOpen"
      :id="menuId"
      ref="popover"
      class="popover"
      role="dialog"
      :aria-labelledby="titleId"
      tabindex="-1"
    >
      <span class="arrow" aria-hidden="true" />
      <HouseholdMenuContent
        :group="group"
        variant="popover"
        :title-id="titleId"
        @rename="startRename"
        @close="close"
      />
    </div>

    <BaseDialog
      v-if="!desktop"
      :id="menuId"
      v-model:open="sheetOpen"
      class="sheet"
      :title="group.name"
      inner-scroll
    >
      <template #leading><HouseholdMenuHouse /></template>
      <template #subtitle>
        <span class="viewer">{{ viewerLine }}</span>
      </template>
      <HouseholdMenuContent
        v-if="sheetOpen"
        :group="group"
        variant="sheet"
        @rename="startRename"
        @close="close"
      />
    </BaseDialog>

    <RenameGroupDialog v-model:open="renameOpen" :group="group" />
  </div>
</template>

<style scoped>
.household-menu {
  position: relative;
  min-width: 0;
}

.toggle {
  min-width: 0;
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 2px;
  /* As high as the head row on the phone (44px); the desktop sets 48px. */
  min-height: 2.75rem;
  padding: 0 0 0 var(--space-1);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  /* White on the green phone header, ink on the desktop page. */
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.name {
  min-width: 0;
  overflow: hidden;
  font-size: 1.25rem;
  font-weight: var(--font-weight-display);
  line-height: 1.625rem;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toggle :deep(svg) {
  flex: none;
}

/* The sheet's title and the line below it, as in the design (22px, not
   BaseDialog's 24px, so long names fit next to the house). */
.sheet :deep(.title) {
  font-size: 1.375rem;
  line-height: 1.75rem;
}

.viewer {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

/* Below the name, 400px wide; only its member list scrolls when the window
   is low. Above the list, the context column and the sync pop-up's 12. */
.popover {
  position: absolute;
  top: calc(100% + var(--space-3));
  left: -6px;
  z-index: 13;
  width: 25rem;
  max-height: min(47.5rem, 100vh - 8.75rem);
  display: flex;
  flex-direction: column;
  padding: var(--space-4);
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 1.5rem;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-menu);
  text-align: left;
}

/* A square turned by 45° with two borders, pointing up at the name. */
.arrow {
  position: absolute;
  top: -9px;
  left: 40px;
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border-top: var(--border-width-md) solid var(--color-border);
  border-left: var(--border-width-md) solid var(--color-border);
  border-radius: 3px 0 0 0;
  background: var(--color-surface);
  transform: rotate(45deg);
}

@media (min-width: 48rem) {
  .toggle {
    gap: var(--space-1);
    min-height: var(--size-touch);
    padding-left: 0;
  }

  .toggle :deep(svg) {
    width: 1.5rem;
    height: 1.5rem;
  }

  .name {
    font-size: 2.375rem;
    font-weight: var(--font-weight-black);
    line-height: 2.75rem;
    letter-spacing: -0.03em;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}

/* Large screens: the name even larger (80rem: CONTEXT_COLUMN_QUERY). */
@media (min-width: 80rem) {
  .name {
    font-size: 2.5rem;
    line-height: 2.875rem;
  }

  .toggle {
    gap: var(--space-1-5);
  }

  .toggle :deep(svg) {
    width: 1.75rem;
    height: 1.75rem;
  }
}
</style>
