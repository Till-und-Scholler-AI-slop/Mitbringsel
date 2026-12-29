<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import RecipePicture from '@/components/recipes/RecipePicture.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'

// The picture in the editor (design "rezepte-weg3b-a7", "b3"): as it will
// look once the draft is saved, with the button that opens the sheet to
// choose, crop or remove it (ImageSheet, at the editor's root). If the
// device could not store the change (it is full), a note below says that
// only this tab has it.
// data-editor-picture: takes the focus when a removed picture is back (ImageSheet).
defineEmits<{ open: [] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const shown = computed(() => draft.image.value)
</script>

<template>
  <div class="editor-picture">
    <div :class="['stage', { 'stage--photo': shown.image }]">
      <RecipePicture
        :recipe-id="draft.id"
        :title="draft.content.value.title"
        :image="shown.image"
        :files="shown.files"
        :source="shown.source"
      />
      <span v-if="!shown.image" class="optional">{{ t('recipes.editor.image.optional') }}</span>
      <button
        type="button"
        class="open press-sticker"
        aria-haspopup="dialog"
        data-editor-picture
        @click="$emit('open')"
      >
        <BaseIcon name="camera" :size="20" :stroke-width="2.5" />
        {{ shown.image ? t('recipes.editor.image.change') : t('recipes.editor.image.add') }}
      </button>
    </div>
    <!-- Always there, so a screen reader notices the note coming in. -->
    <div aria-live="polite">
      <p v-if="shown.onlyInThisTab" class="note">
        <BaseIcon class="note-icon" name="alert" :size="20" :stroke-width="2.5" />
        <span>
          <strong class="note-title">{{
            shown.files
              ? t('recipes.editor.image.onlyInThisTab.title')
              : t('recipes.editor.image.onlyInThisTab.titleChange')
          }}</strong>
          {{
            shown.files
              ? t('recipes.editor.image.onlyInThisTab.text')
              : t('recipes.editor.image.onlyInThisTab.textChange')
          }}
        </span>
      </p>
    </div>
  </div>
</template>

<style scoped>
.stage {
  position: relative;
}

/* White with an ink edge in both themes, as it stands on a picture (as the
   round buttons of RecipeTopBar). */
.open {
  position: absolute;
  bottom: 0.75rem;
  left: 0.75rem;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  max-width: calc(100% - 1.5rem);
  min-height: 2.875rem;
  box-sizing: border-box;
  padding: var(--space-1) 1.125rem var(--space-1) 0.875rem;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: 1.4375rem;
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  line-height: 1.2;
  text-align: left;
  rotate: -2deg;
}

.open :deep(svg) {
  flex: none;
}

/* A photo can have any color, blue too: a dark ring with a white one inside
   it shows on each (docs/design.md). */
.stage--photo .open:focus-visible {
  outline-color: var(--color-on-accent);
  box-shadow: 0 0 0 var(--border-width-lg) var(--color-accent-white);
}

.optional {
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;
  padding: 1px 0.625rem;
  border: var(--border-width-sm) dashed var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  font-size: 0.75rem;
  font-weight: var(--font-weight-black);
}

/* A large font on the phone: the button needs the room, and the hint next to
   "Speichern" says that the picture is optional. */
@media (width < 18rem) {
  .optional {
    display: none;
  }
}

.note {
  display: flex;
  gap: 0.625rem;
  margin: 0.625rem 0 0;
  padding: 0.625rem 0.875rem;
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-md);
  background: var(--color-danger-surface);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.note-icon {
  flex: none;
  color: var(--color-danger-text);
}

.note span {
  min-width: 0;
  overflow-wrap: break-word;
}

.note-title {
  display: block;
  font-weight: var(--font-weight-black);
}
</style>
