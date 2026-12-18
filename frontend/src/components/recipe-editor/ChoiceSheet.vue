<script setup lang="ts">
import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'

// A sheet that asks how to go on after saving did not work out (design
// "rezepte-zustand2-konflikt-a"): a round icon before the title, what
// happened, and the ways out as DialogChoice buttons in the slot. Closing it
// keeps everything as it is.
defineProps<{ title: string; text: string; icon: IconName; tone: 'sun' | 'tomato' }>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <BaseDialog v-model:open="open" :title="title">
    <template #leading>
      <span :class="['badge', `badge--${tone}`]" aria-hidden="true">
        <BaseIcon :name="icon" :size="20" :stroke-width="2.75" />
      </span>
    </template>
    <p class="text">{{ text }}</p>
    <div class="choices">
      <slot />
    </div>
  </BaseDialog>
</template>

<style scoped>
.badge {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  color: var(--color-on-accent);
}

.badge--sun {
  background: var(--color-accent-sun);
}

.badge--tomato {
  background: var(--color-accent-tomato);
}

.text {
  margin: 0;
  padding: var(--space-3) 0.875rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.375rem;
  overflow-wrap: break-word;
}

.choices {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
