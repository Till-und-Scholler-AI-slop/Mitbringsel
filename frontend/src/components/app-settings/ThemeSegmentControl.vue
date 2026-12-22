<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import type { Theme } from '@/types/api'

interface ThemeOption {
  value: Theme
  icon: IconName
  labelKey: string
}

const OPTIONS: readonly ThemeOption[] = [
  { value: 'light', icon: 'sun', labelKey: 'appSettings.general.theme.light' },
  { value: 'dark', icon: 'moon', labelKey: 'appSettings.general.theme.dark' },
  { value: 'system', icon: 'monitor', labelKey: 'appSettings.general.theme.system' },
]

defineProps<{
  modelValue: Theme
  labelledBy: string
  describedBy?: string
}>()

const emit = defineEmits<{ 'update:modelValue': [value: Theme] }>()

const { t } = useI18n()
const optionEls = new Map<Theme, HTMLButtonElement>()

function setOptionRef(value: Theme, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLButtonElement) {
    optionEls.set(value, el)
  } else {
    optionEls.delete(value)
  }
}

function select(value: Theme) {
  emit('update:modelValue', value)
}

function onKeydown(event: KeyboardEvent, index: number) {
  let nextIndex: number | null = null
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    nextIndex = (index + 1) % OPTIONS.length
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    nextIndex = (index - 1 + OPTIONS.length) % OPTIONS.length
  } else if (event.key === 'Home') {
    nextIndex = 0
  } else if (event.key === 'End') {
    nextIndex = OPTIONS.length - 1
  }
  if (nextIndex === null) return

  const target = OPTIONS[nextIndex]
  if (!target) return
  event.preventDefault()
  select(target.value)
  optionEls.get(target.value)?.focus()
}
</script>

<template>
  <div
    role="radiogroup"
    class="segment"
    :aria-labelledby="labelledBy"
    :aria-describedby="describedBy"
  >
    <button
      v-for="(option, index) in OPTIONS"
      :key="option.value"
      :ref="(el) => setOptionRef(option.value, el)"
      type="button"
      role="radio"
      class="option press-inset"
      :aria-checked="modelValue === option.value"
      :tabindex="modelValue === option.value ? 0 : -1"
      @click="select(option.value)"
      @keydown="onKeydown($event, index)"
    >
      <BaseIcon class="icon" :name="option.icon" :size="18" />
      <span>{{ t(option.labelKey) }}</span>
    </button>
  </div>
</template>

<style scoped>
.segment {
  width: 100%;
  display: flex;
  gap: 2px;
  padding: 3px;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-bg);
}

.option {
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: var(--size-button-sm);
  padding: 0 var(--space-1-5);
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  white-space: nowrap;
}

.option[aria-checked='true'] {
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
}

.icon {
  flex: none;
}

/* A 320 px phone (SettingsSection is the container, 15.5rem there): the
   three options only fit side by side with less room around the words. A
   360 px phone at 100 % (18rem) keeps the full room. */
@container (15rem <= width < 17rem) {
  .option {
    gap: 0.125rem;
    padding: 0 0.125rem;
  }
}

/* A narrower section, as with a large font on the phone: the three options
   do not fit side by side, so they stand one below the other, each as wide
   as the control. The frame keeps the round ends of the options. A 320 px
   phone at 100 % keeps them in one row. */
@container (width < 15rem) {
  .segment {
    flex-direction: column;
    border-radius: calc(var(--size-button-sm) / 2 + 3px + var(--border-width-md));
  }

  .option {
    flex-basis: auto;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
    hyphens: auto;
  }
}

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .segment {
    width: auto;
  }

  .option {
    gap: var(--space-1-5);
    padding: 0 0.875rem;
  }
}
</style>
