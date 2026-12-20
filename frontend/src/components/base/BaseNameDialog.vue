<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import { useAsyncAction } from '@/composables/useAsyncAction'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { validateName, type DisplayNameProblem } from '@/services/names'

// Shared dialog for creating or renaming a named entity (group, list, the
// user's display name). Validates emptiness and length itself against
// `maxLength`. With `initialName` it starts prefilled and closes without
// calling `save` when the normalized value is unchanged, unless `changed`
// says that a field in the default slot (below the name) differs from its
// start value.
//
// By default a name is trimmed and only its length is checked (groups,
// lists). `normalize` and `validate` replace both, e.g. for display names
// (NFC, collapsed whitespace, no invisible characters); a validate that can
// report 'invalidChars' needs `invalidCharsError`.
const props = withDefaults(
  defineProps<{
    title: string
    label: string
    placeholder?: string
    hint?: string
    cancelLabel: string
    submitLabel: string
    maxLength: number
    /** A text, or one built from how many characters are too many. */
    tooLongError: string | ((excess: number) => string)
    /** Shown once the field was edited and then left empty. */
    emptyError: string
    /** Shown when `validate` reports invisible or control characters. */
    invalidCharsError?: string
    initialName?: string
    changed?: boolean
    /** What is saved and compared with `initialName`; trims by default. */
    normalize?: (name: string) => string
    /** The problem of a name; by default 1 to `maxLength` characters after trimming. */
    validate?: (name: string, maxLength: number) => DisplayNameProblem | null
    save: (normalizedName: string) => Promise<void>
  }>(),
  {
    normalize: (name: string) => name.trim(),
    validate: validateName,
  },
)

const emit = defineEmits<{ 'update:name': [name: string] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const { online } = useOnlineStatus()

const name = ref('')
const { busy, errorCode, errorMessage, run } = useAsyncAction()

const problem = computed(() => props.validate(name.value, props.maxLength))

// The counter counts what is saved, like the validation: collapsed spaces
// and combined accents do not turn it red while the name is fine.
const normalizedLength = (value: string) => Array.from(props.normalize(value)).length

// True once the user typed in the field and then left it. Only then is an
// empty name an error: whoever opens the dialog and cancels right away is
// not scolded, and the message does not push the buttons away under the
// pointer on the way to "Cancel".
const edited = ref(false)
const touched = ref(false)

function onBlur() {
  if (edited.value) touched.value = true
}

// "Too long" is shown while typing, "empty" after leaving the field (and
// then live, until a name is there again). A server error is shown until
// the name changes.
const error = computed(() => {
  if (problem.value === 'tooLong') {
    if (typeof props.tooLongError === 'string') return props.tooLongError
    return props.tooLongError(normalizedLength(name.value) - props.maxLength)
  }
  if (problem.value === 'invalidChars') return props.invalidCharsError ?? null
  if (problem.value === 'empty' && touched.value) return props.emptyError
  return errorCode.value ? errorMessage.value : null
})

// Every opening starts with `initialName` (or empty when creating).
// immediate: the parent may render the dialog already open.
watch(
  open,
  (isOpen) => {
    if (isOpen) {
      name.value = props.initialName ?? ''
      errorCode.value = null
      edited.value = false
      touched.value = false
    }
  },
  { immediate: true },
)

watch(name, (value) => {
  errorCode.value = null
  emit('update:name', value)
})

async function submit() {
  if (problem.value || busy.value || !online.value) return
  const normalized = props.normalize(name.value)
  // Nothing to save; no request for the same name. The start value is
  // normalized too: an untouched Google name with a double space must not
  // become an own name.
  if (
    props.initialName !== undefined &&
    normalized === props.normalize(props.initialName) &&
    !props.changed
  ) {
    open.value = false
    return
  }
  await run(async () => {
    await props.save(normalized)
    open.value = false
  })
}
</script>

<template>
  <BaseDialog v-model:open="open" :title="title">
    <form class="form" novalidate @submit.prevent="submit">
      <BaseInput
        v-model="name"
        :label="label"
        :placeholder="placeholder"
        :hint="hint"
        :error="error"
        :max-length="maxLength"
        :count="normalizedLength"
        autocomplete="off"
        autofocus
        @input="edited = true"
        @blur="onBlur"
      />
      <slot />
      <BaseOfflineNotice v-if="!online" variant="inline" :text="t('offline.actionHint')" />
      <div class="actions">
        <!-- mousedown.prevent: pressing "Cancel" must not take the focus from
             the field. Otherwise the field is left (maybe empty), the error
             appears, pushes the button down under the pointer, and the
             click is lost. -->
        <BaseButton variant="secondary" class="cancel" @mousedown.prevent @click="open = false">
          {{ cancelLabel }}
        </BaseButton>
        <BaseButton
          type="submit"
          class="submit"
          :loading="busy"
          :disabled="problem !== null || !online"
        >
          {{ submitLabel }}
        </BaseButton>
      </div>
    </form>
  </BaseDialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.actions {
  display: flex;
  /* One below the other once both do not fit (large fonts), as in
     ConfirmDialog; with a basis of 0 they wrap only then. */
  flex-wrap: wrap;
  gap: var(--space-3);
}

.cancel {
  flex: 1;
}

.submit {
  flex: 1.5;
}
</style>
