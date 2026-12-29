<script setup lang="ts">
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'

// The frame of an optional field at the end of the editor (design
// "Dauer-Zeile"): the icon, the label and a note below it, which describes
// the field as `${fieldId}-hint`. The field (default slot) stands beside
// them, or below in the full width (`stacked`).
defineProps<{ icon: IconName; label: string; note: string; fieldId: string; stacked?: boolean }>()
</script>

<template>
  <div :class="['row', { 'row--stacked': stacked }]">
    <span class="text">
      <BaseIcon class="icon" :name="icon" :size="22" />
      <span class="words">
        <label :for="fieldId" class="label">{{ label }}</label>
        <span :id="`${fieldId}-hint`" class="note">{{ note }}</span>
      </span>
    </span>
    <span class="entry"><slot /></span>
  </div>
</template>

<style scoped>
.row {
  /* For the query below: the field goes under the label once both do not
     fit side by side (large fonts), but not on a 320 px phone at 100 %. */
  container-type: inline-size;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) 0.625rem;
  min-height: 4rem;
  box-sizing: border-box;
  padding: var(--space-2) 0.625rem var(--space-2) var(--space-3);
  border: var(--border-width-md) dashed var(--color-text-muted);
  border-radius: var(--radius-lg);
}

.row--stacked {
  padding-block: var(--space-3) 0.625rem;
}

.text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

.icon {
  flex: none;
  color: var(--color-text-muted);
}

.words {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.label {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.note {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
}

.entry {
  /* May shrink, so what stands after the field wraps under it rather than
     out of the frame (320 px at 200 %). */
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1-5);
}

.row--stacked .entry {
  flex: 1 1 100%;
}

/* Under the label, in line with it: past the icon (22 px) and its gap. */
@container (width < 16rem) {
  .row:not(.row--stacked) .entry {
    margin-left: calc(22px + 0.625rem);
  }
}
</style>
