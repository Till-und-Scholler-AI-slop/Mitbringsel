<script setup lang="ts">
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'

// A round icon in front of a box in the account deletion dialog. The tone
// carries the meaning: danger (warning), success (household), soft-danger
// (deleted), sun (heads-up), muted (small, inside a chip).
withDefaults(
  defineProps<{
    icon: IconName
    tone: 'danger' | 'success' | 'soft-danger' | 'sun' | 'muted'
    small?: boolean
  }>(),
  { small: false },
)
</script>

<template>
  <span
    :class="['icon-badge', `icon-badge--${tone}`, { 'icon-badge--small': small }]"
    aria-hidden="true"
  >
    <BaseIcon :name="icon" :size="small ? 15 : 18" />
  </span>
</template>

<style scoped>
.icon-badge {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  box-sizing: border-box;
  border-radius: var(--radius-full);
}

.icon-badge--small {
  width: 1.75rem;
  height: 1.75rem;
}

.icon-badge--danger {
  background: var(--color-danger);
  color: var(--color-on-danger);
}

.icon-badge--success {
  background: var(--color-success);
  color: var(--color-on-success);
}

.icon-badge--soft-danger {
  background: var(--color-danger-surface);
  color: var(--color-danger-text);
}

.icon-badge--sun {
  border: var(--border-width-sm) solid var(--color-border);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}

.icon-badge--muted {
  background: var(--color-muted-bg);
  color: var(--color-text);
}
</style>
