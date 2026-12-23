<script setup lang="ts">
import BaseSpinner from './BaseSpinner.vue'

// danger: a dangerous action on a page (light red). danger-solid: the final
// "yes, do it" in a confirmation dialog (filled red, flat).
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-solid' | 'ghost'
export type ButtonSize = 'sm' | 'md' | 'lg'

const SPINNER_SIZES: Record<ButtonSize, number> = {
  sm: 16,
  md: 18,
  lg: 20,
}

// Sticker buttons sink onto their shadow, the flat danger-solid sinks into
// the page (docs/conventions.md, press feedback).
const PRESS: Record<ButtonVariant, string | undefined> = {
  primary: 'press-sticker',
  secondary: 'press-sticker',
  danger: 'press-sticker',
  'danger-solid': 'press-inset',
  ghost: undefined,
}

// wraps: a long label may wrap and break in a narrow window (large fonts),
// for an sm or md button that has its line to itself. lg always does.
// While loading the button is disabled too, so a second click cannot start
// the same action twice.
withDefaults(
  defineProps<{
    variant?: ButtonVariant
    size?: ButtonSize
    type?: 'button' | 'submit' | 'reset'
    loading?: boolean
    disabled?: boolean
    wraps?: boolean
  }>(),
  {
    variant: 'primary',
    size: 'md',
    type: 'button',
    loading: false,
    disabled: false,
    wraps: false,
  },
)
</script>

<template>
  <button
    :type="type"
    :class="[
      'base-button',
      `base-button--${variant}`,
      `base-button--${size}`,
      { 'base-button--wraps': wraps },
      PRESS[variant],
    ]"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
  >
    <BaseSpinner v-if="loading" :size="SPINNER_SIZES[size]" />
    <slot />
  </button>
</template>

<style scoped>
.base-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  border: var(--border-width-md) solid transparent;
  border-radius: var(--radius-full);
  font-weight: var(--font-weight-black);
  line-height: var(--line-height-tight);
  cursor: pointer;
}

/* The icon keeps its size when the label needs the room and wraps. */
.base-button :deep(svg) {
  flex: none;
}

.base-button--sm {
  min-height: var(--size-button-sm);
  padding: 0 var(--space-3);
  font-size: var(--font-size-sm);
}

.base-button--md {
  min-height: var(--size-touch);
  padding: 0 var(--space-5);
  font-size: var(--font-size-md);
}

/* A long label wraps (large fonts), so the button may get taller than its
   min-height: the text keeps clear of the border, and the corners stay as
   round as those of one line (half of --size-button-lg). Fully round ends
   would cut into the first and the last line. */
.base-button--lg {
  min-height: var(--size-button-lg);
  padding: var(--space-1) var(--space-6);
  border-radius: calc(var(--size-button-lg) / 2);
  font-size: var(--font-size-button-lg);
}

/* A narrow window, as with a large font on the phone: less room at the
   sides, and a word that still does not fit breaks (with a hyphen where the
   browser can). The window and not a container, as the button stands in
   cards and in sheets. Only lg, which has its line to itself there: two sm
   or md side by side would get narrower than their words. */
@media (width < 18rem) {
  .base-button--lg {
    padding-inline: var(--space-3);
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  /* An icon goes above the label once both do not fit on one line. */
  .base-button--wraps {
    flex-wrap: wrap;
    row-gap: 2px;
    max-width: 100%;
    padding: var(--space-1) var(--space-2);
    border-radius: calc(var(--size-touch) / 2);
    overflow-wrap: anywhere;
  }
}

.base-button:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

/* Sticker buttons sink onto their shadow when pressed (press-sticker). */
.base-button--primary,
.base-button--secondary,
.base-button--danger {
  box-shadow: var(--shadow-sticker);
}

.base-button--primary {
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
}

.base-button--secondary {
  border-color: var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
}

.base-button--danger {
  border-color: var(--color-danger);
  background: var(--color-danger-surface);
  color: var(--color-danger-text);
}

.base-button--danger-solid {
  border-color: var(--color-on-accent);
  background: var(--color-danger);
  color: var(--color-on-danger);
}

/* Ghost intentionally keeps narrower horizontal padding than md/lg pill buttons,
   so size only scales height and font size (with sm narrowed further below). */
.base-button--ghost {
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  font-weight: var(--font-weight-heavy);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.base-button--ghost.base-button--sm {
  padding: 0 var(--space-2);
}
</style>
