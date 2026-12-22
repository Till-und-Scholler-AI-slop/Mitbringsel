<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import BaseSearchField from '@/components/base/BaseSearchField.vue'
import { searchTargets, useListTargets, type ListTarget } from '@/composables/useListTargets'
import type { Group } from '@/types/api'

import ListTargetNotice from './ListTargetNotice.vue'
import ListTargetRow from './ListTargetRow.vue'

// "Liste wählen" (board "rezepte-liste2-z-picker-hell"): the active lists of
// all households. A tap chooses and closes; ×, Escape and a tap beside it
// keep the list. Many lists get a search and the last used ones on top. It
// belongs next to the sheet "Auf die Liste" in the template, not into it.

// From this many lists on: with fewer, all fit on the screen and "Zuletzt
// benutzt" would only show the same lists twice.
const SEARCH_FROM = 6
const ANNOUNCE_DELAY_MS = 1000

const open = defineModel<boolean>('open', { required: true })
/** The ID of the chosen list. Only a tap changes it, also when it is gone. */
const listId = defineModel<string | null>('listId', { required: true })

const { t } = useI18n()
const { state, targets, recent, missing, load } = useListTargets()

const query = ref('')
const searching = computed(() => query.value.trim() !== '')
// Not while someone types: the field must not go because a list is deleted.
const many = computed(() => targets.value.length >= SEARCH_FROM || query.value !== '')
const hits = computed(() => searchTargets(targets.value, query.value))
const recentShown = computed(() => (many.value && !searching.value ? recent.value : []))

const households = computed(() => {
  const byGroup = new Map<string, { group: Group; targets: ListTarget[] }>()
  for (const target of hits.value) {
    const { group } = target
    const entry = byGroup.get(group.id) ?? { group, targets: [] }
    entry.targets.push(target)
    byGroup.set(group.id, entry)
  }
  return [...byGroup.values()]
})

function choose(target: ListTarget) {
  listId.value = target.list.id
  open.value = false
}

// The result of the search for screen readers, 1 s after the last letter.
// Emptied first, so the same text is said again after another search.
const announced = ref('')
let announceTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(announceTimer))

watch(query, () => {
  clearTimeout(announceTimer)
  announced.value = ''
  if (!searching.value) return
  announceTimer = setTimeout(() => {
    const count = hits.value.length
    announced.value =
      count === 0
        ? t('recipes.addToList.picker.noHits')
        : t('recipes.addToList.picker.hits', { count }, count)
  }, ANNOUNCE_DELAY_MS)
})

watch(
  open,
  (isOpen) => {
    query.value = ''
    if (isOpen) load()
  },
  { immediate: true },
)

// Someone deletes the list the focus is on: the focus stays among the lists
// instead of falling out of the dialog.
const content = useTemplateRef<HTMLDivElement>('content')
watch([state, targets, missing], async () => {
  const held = content.value?.contains(document.activeElement)
  await nextTick()
  if (held && document.activeElement === document.body) content.value?.focus()
})

const recentTitleId = useId()
const groupTitleId = useId()
</script>

<template>
  <BaseDialog
    v-model:open="open"
    :class="['picker', { 'picker--many': many }]"
    :title="t('recipes.addToList.picker.title')"
    :close-label="t('recipes.addToList.picker.close')"
    autofocus-close
    inner-scroll
  >
    <div v-if="open" ref="content" class="content" tabindex="-1">
      <ListTargetNotice v-if="state !== 'ready'" class="notice" :state="state" @retry="load" />
      <template v-else>
        <BaseSearchField
          v-if="many"
          v-model="query"
          class="search"
          :label="t('recipes.addToList.picker.search')"
        />
        <div class="body">
          <section v-if="recentShown.length > 0" class="section">
            <h3 :id="recentTitleId" class="label">{{ t('recipes.addToList.picker.recent') }}</h3>
            <ul class="rows" :aria-labelledby="recentTitleId">
              <li v-for="target in recentShown" :key="target.list.id">
                <ListTargetRow
                  :target="target"
                  :current="target.list.id === listId"
                  show-group
                  @choose="choose(target)"
                />
              </li>
            </ul>
          </section>

          <section v-for="entry in households" :key="entry.group.id" class="section">
            <h3 :id="`${groupTitleId}-${entry.group.id}`" class="household">
              <span class="house" aria-hidden="true"><BaseIcon name="home" :size="18" /></span>
              <span class="household-name">{{ entry.group.name }}</span>
            </h3>
            <ul class="rows" :aria-labelledby="`${groupTitleId}-${entry.group.id}`">
              <li v-for="target in entry.targets" :key="target.list.id">
                <ListTargetRow
                  :target="target"
                  :current="target.list.id === listId"
                  @choose="choose(target)"
                />
              </li>
            </ul>
          </section>

          <p v-if="hits.length === 0" class="no-hits">{{ t('recipes.addToList.picker.noHits') }}</p>

          <!-- Also while searching: the list may be one of these. -->
          <section v-for="{ group, failed } in missing" :key="group.id" class="section">
            <h3 class="household">
              <span class="house" aria-hidden="true"><BaseIcon name="home" :size="18" /></span>
              <span class="household-name">{{ group.name }}</span>
            </h3>
            <template v-if="failed">
              <BaseInlineError :text="t('recipes.addToList.noTarget.failed')" />
              <BaseButton class="retry" variant="secondary" size="sm" @click="load">
                <BaseIcon name="retry" /> {{ t('common.retry') }}
              </BaseButton>
            </template>
            <BaseLoadingState v-else :text="t('recipes.addToList.noTarget.loading')" />
          </section>
        </div>
      </template>
      <p class="search-status sr-only" role="status">{{ announced }}</p>
    </div>
  </BaseDialog>
</template>

<style scoped>
.picker :deep(.panel--inner-scroll) {
  padding-bottom: 0;
}

/* The same height for every search, so the field stays where it is while the
   hits get fewer, and clear of the keyboard of a phone. */
.picker--many :deep(.panel--inner-scroll) {
  height: calc(100% - 5.5rem);
}

.content {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.picker--many .content {
  flex-grow: 1;
}

.content:focus {
  outline: none;
}

.search {
  flex: none;
}

.notice {
  flex: none;
  margin-bottom: calc(var(--space-6) + env(safe-area-inset-bottom));
}

/* The lists scroll; title and search stay. The margin gives the border of
   the rows and the focus ring room, so names line up with the title. */
.body {
  container-type: inline-size;
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin: 0 calc(-1 * var(--space-2));
  padding: var(--space-2) var(--space-2) calc(var(--space-6) + env(safe-area-inset-bottom));
}

.section {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.label {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.household {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.house {
  flex: none;
  display: grid;
  place-items: center;
  width: 1.875rem;
  height: 1.875rem;
  border-radius: var(--radius-full);
  background: var(--color-house-bg);
  color: var(--color-house-text);
}

.household-name {
  min-width: 0;
  overflow-wrap: anywhere;
}

.rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.retry {
  align-self: flex-start;
}

.no-hits {
  margin: 0;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-semibold);
}

/* Large text or a low window: title and search would leave the lists almost
   no room, so the whole sheet scrolls and reaches further up. In em, as in
   the filter sheet. */
@media (max-height: 36em) {
  .picker :deep(.panel--inner-scroll) {
    max-height: calc(100% - 2.5rem);
  }

  .picker--many :deep(.panel--inner-scroll) {
    height: calc(100% - 2.5rem);
  }

  .content,
  .body {
    flex: none;
    overflow: visible;
  }
}

@media (min-width: 48rem) {
  .picker :deep(.panel--inner-scroll) {
    max-height: 100%;
  }

  .picker--many :deep(.panel--inner-scroll) {
    height: min(100%, 44rem);
  }
}
</style>
