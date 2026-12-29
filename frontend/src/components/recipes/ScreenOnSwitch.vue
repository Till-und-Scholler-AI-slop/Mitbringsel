<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseSwitch from '@/components/base/BaseSwitch.vue'
import { useWakeLock } from '@/composables/useWakeLock'
import { isScreenOnRemembered, rememberScreenOn } from '@/services/screenOn'

// "Bildschirm anlassen" beside "Zubereitung" (#647): as long as it is on and
// this is on the page, the screen does not go off. Only for browsers that can
// (canKeepScreenOn). It stands in a row that wraps (RecipeSteps): the switch
// beside the heading, what it has to say on a line of its own, so the switch
// stays where it is.
const { t } = useI18n()
// The label has a soft hyphen and the name goes without, as in GroupSwitch.
const label = computed(() => t('recipes.read.screenOn.label'))
const name = computed(() => label.value.replaceAll('\u00ad', ''))
const on = ref(isScreenOnRemembered())
const { refused } = useWakeLock(on)

function onSwitch(value: boolean) {
  on.value = value
  rememberScreenOn(value)
}
</script>

<template>
  <div class="screen-on">
    <BaseSwitch class="switch" :model-value="on" :aria-label="name" @update:model-value="onSwitch">
      {{ label }}
    </BaseSwitch>
    <!-- Always there: a screen reader only speaks what comes into a status
         region it already knows. -->
    <div class="status" role="status">
      <p v-if="refused" class="refused">{{ t('recipes.read.screenOn.refused') }}</p>
    </div>
  </div>
</template>

<style scoped>
.screen-on {
  display: contents;
}

/* Its text and its track stand at the edges of the row, not its padding. */
.switch {
  max-width: none;
  margin: 0 calc(-1 * var(--space-1)) 0 calc(-1 * var(--space-2));
}

.status {
  flex: 1 0 100%;
}

.refused {
  margin: 0 0 var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25rem;
  overflow-wrap: break-word;
}
</style>
