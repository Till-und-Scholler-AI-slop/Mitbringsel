<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'

// The recipe of this editor was deleted elsewhere, on another device or in
// another tab (design "rezepte-geloescht-b*", #409): a card at the top of
// the content, in both layouts. Unchanged, "Schließen" is the way out (the
// editor throws the draft away without a question) and "Als neues Rezept
// speichern" brings back a recipe deleted by mistake; changed, saving it as
// new comes first and "Verwerfen" throws the changes away. A region with a
// heading, not a live region: its buttons would be read out with it. The
// editor announces it once. Saving is locked offline (`locked`), like
// "Speichern"; the offline card above says why.
defineProps<{ unchanged: boolean; locked: boolean }>()
const emit = defineEmits<{ keep: []; discard: []; close: [] }>()

const { t } = useI18n()
const headingId = useId()
</script>

<template>
  <section class="gone" :aria-labelledby="headingId">
    <div class="layout">
      <div class="head">
        <span class="icon" aria-hidden="true"><BaseIcon name="trash" :size="20" /></span>
        <div class="text">
          <h2 :id="headingId" class="title">{{ t('recipes.editor.gone.cardTitle') }}</h2>
          <p class="message">
            {{
              unchanged
                ? t('recipes.editor.gone.cardUnchanged')
                : t('recipes.editor.gone.cardChanged')
            }}
          </p>
        </div>
      </div>
      <div class="actions">
        <button
          v-if="unchanged"
          type="button"
          class="button button--primary press-sticker"
          @click="emit('close')"
        >
          {{ t('recipes.editor.gone.close') }}
        </button>
        <button
          type="button"
          :class="['button', { 'button--primary press-sticker': !unchanged && !locked }]"
          :aria-disabled="locked || undefined"
          @click="!locked && emit('keep')"
        >
          <BaseIcon v-if="locked" name="cloudOff" :size="18" :stroke-width="2.5" />
          {{ t('recipes.editor.gone.keep') }}
        </button>
        <button v-if="!unchanged" type="button" class="button" @click="emit('discard')">
          {{ t('recipes.editor.gone.discard') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.gone {
  flex: none;
  container-type: inline-size;
  padding: 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 1.375rem;
  background: var(--color-danger-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-card);
}

.layout {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* The text wraps under the icon once it would get narrower than 8.75rem
   (large fonts). */
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.625rem var(--space-3);
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-accent-tomato);
  color: var(--color-primary-contrast);
  transform: rotate(-4deg);
}

.text {
  flex: 1 1 8.75rem;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
  overflow-wrap: break-word;
}

.title,
.message {
  margin: 0;
}

.title {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--space-12);
  box-sizing: border-box;
  padding: 0.375rem var(--space-4);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  line-height: 1.25rem;
  text-align: center;
  cursor: pointer;
}

.button--primary {
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
}

.button[aria-disabled='true'] {
  border-style: dashed;
  border-color: var(--color-text-muted);
  background: transparent;
  color: var(--color-text-muted);
  cursor: default;
}

/* Wide (above the two columns): the buttons next to the text, as wide as
   their labels. */
@container (width >= 40rem) {
  .layout {
    flex-direction: row;
    align-items: center;
  }

  .head {
    flex: 1;
  }

  .actions {
    flex-direction: row;
  }

  .button {
    width: auto;
    padding: 0.375rem var(--space-5);
  }
}
</style>
