<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSwitch from '@/components/base/BaseSwitch.vue'
import { isGroupSwitchNew, noteGroupSwitchUsed } from '@/services/groupedLists'

// The switch "Nach Kategorien" in the head of a list (design "kat-schalter-*").
// Until it is used for the first time on this device it is marked as new, and
// that first time a hint says what it does. The list gives it a key, so the
// hint does not follow into another list.
const grouped = defineModel<boolean>({ required: true })

const { t } = useI18n()
// The label has a soft hyphen for a small phone with a large font, where not
// every browser knows how to break the word. Some screen readers would stop at
// it, so the name goes without.
const label = computed(() => t('list.groups.switch.label'))
const name = computed(() => label.value.replaceAll('\u00ad', ''))
const newId = useId()
const isNew = ref(isGroupSwitchNew())
const hintShown = ref(false)
const groupSwitch = ref<InstanceType<typeof BaseSwitch> | null>(null)

function onSwitch(on: boolean) {
  grouped.value = on
  const first = noteGroupSwitchUsed()
  isNew.value = false
  hintShown.value = on && first
}

function closeHint() {
  hintShown.value = false
  // The button that had the focus is gone.
  groupSwitch.value?.focus()
}
</script>

<template>
  <div class="group-switch">
    <div class="line">
      <span v-if="isNew" :id="newId" class="new">{{ t('list.groups.switch.new') }}</span>
      <BaseSwitch
        ref="groupSwitch"
        :model-value="grouped"
        :aria-label="name"
        :aria-describedby="isNew ? newId : undefined"
        @update:model-value="onSwitch"
      >
        {{ label }}
      </BaseSwitch>
    </div>
    <!-- Always there: a screen reader only speaks what comes into a status
         region it already knows. -->
    <div role="status">
      <div v-if="hintShown" class="hint">
        <button
          type="button"
          class="close"
          :aria-label="t('list.groups.switch.closeHint')"
          @click="closeHint"
        >
          <BaseIcon name="close" :size="20" />
        </button>
        <p class="text">{{ t('list.groups.switch.hint') }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The switch is a touch target high; the line takes part of the gaps around
   it, so the list does not move down more than it has to. */
.group-switch {
  margin: calc(-1 * var(--space-2)) 0 -0.625rem;
}

/* With a large font "Neu" goes above the switch. */
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0 var(--space-2);
}

.new {
  flex: none;
  padding: 2px var(--space-2);
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font-size: 0.75rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1rem;
}

.hint {
  display: flow-root;
  margin: 0.375rem 0 0.625rem;
  padding: var(--space-1) var(--space-1) 0.625rem 0.875rem;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

/* Floats, so a large font has the whole width below it. */
.close {
  float: right;
  display: grid;
  place-items: center;
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  margin-left: var(--space-2);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
}

.text {
  margin: 0;
  padding-top: 0.625rem;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25rem;
  overflow-wrap: break-word;
  hyphens: auto;
}

/* Large screens have larger gaps in the list (ListItems). */
@media (min-width: 80rem) {
  .group-switch {
    margin: -1rem 0 -1.125rem;
  }

  .hint {
    margin: var(--space-1) 0 1.125rem;
  }
}
</style>
