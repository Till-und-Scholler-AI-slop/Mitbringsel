<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRouter } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeDeleteDialog from '@/components/recipes/RecipeDeleteDialog.vue'
import { useDurationText } from '@/composables/useDurationText'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useLeaveDeletedRecipe } from '@/composables/useLeaveDeletedRecipe'
import { useLineFormat } from '@/composables/useLineFormat'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { usePageReplace } from '@/composables/usePageReplace'
import { draftChanges } from '@/composables/useRecipeDraft'
import { backOrReplace } from '@/router/historyNav'
import { apiErrorCode, ERROR_CODE_NETWORK } from '@/services/api/client'
import { rememberDeletedRecipe, wasDeletedHere } from '@/services/deletedRecipes'
import { quantityText } from '@/services/ingredientLine'
import { classificationsOf } from '@/services/recipeClassify'
import { contentOf } from '@/services/recipeContent'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe, RecipeIngredient } from '@/types/api'

// /recipes/:id, a plain read page of a saved recipe, until the recipe view
// (A7 of #285) replaces it: what the recipe says, "Bearbeiten" and
// "Löschen", and a hint when this device holds unsaved changes. It loads the
// recipe fresh and shows the copy on this device meanwhile and offline. A
// draft that was never saved has no page: it opens in the editor. The ID
// comes as a prop, not from useRoute(), as the page may stay behind a
// window (App.vue). The router keeps this page for another ID of the same
// route (back from one recipe to another): it starts over then. A recipe
// deleted in this tab has no page either: back or forward to it skips it,
// also offline and after a reload (#374).
const props = defineProps<{ id: string }>()

const { t } = useI18n()
const router = useRouter()
const recipes = useRecipesStore()
const replacePage = usePageReplace()
const leaveDeleted = useLeaveDeletedRecipe()
const format = useLineFormat()
const durationText = useDurationText()
const { online } = useOnlineStatus()

const fetched = shallowRef<Recipe | null>(null)
const done = ref(false)
// Why the recipe could not be loaded: NETWORK loads again with the
// connection, anything else offers to try again.
const failedCode = ref<string | null>(null)
const failedText = useErrorMessage(failedCode)
const deleting = ref(false)
// Deleted in this tab: the page steps on and shows nothing meanwhile, also
// not in its first render.
const leaving = ref(wasDeletedHere(props.id))
// The recipe the delete sheet opened with: once deleted, the store no
// longer has it, and the sheet must stay to say so.
const toDelete = shallowRef<Recipe | null>(null)

onMounted(open)
watch(() => props.id, open)

async function open() {
  const id = props.id
  fetched.value = null
  done.value = false
  failedCode.value = null
  deleting.value = false
  toDelete.value = null
  leaving.value = wasDeletedHere(id)
  if (leaving.value) {
    leaveDeleted()
    return
  }
  await recipes.loadLocal()
  if (id !== props.id) return
  if (!recipes.get(id) && recipes.draft(id)?.baseSeq === null) {
    replacePage({ name: 'recipe-edit', params: { id } })
    return
  }
  await load()
}

// An answer for an ID the page no longer shows is dropped.
async function load() {
  const id = props.id
  let result: Recipe | null = null
  let code: string | null = null
  // Again after a failure: loading, until the answer says otherwise.
  done.value = false
  try {
    result = await recipes.fetch(id)
  } catch (err) {
    code = apiErrorCode(err)
  }
  if (id !== props.id) return
  fetched.value = result
  failedCode.value = code
  done.value = true
}

// Not loaded for want of a connection: again once it is back.
watch(online, (now) => {
  if (now && failedCode.value === ERROR_CODE_NETWORK) void load()
})

// The own copy follows the store (e.g. saved from another tab); someone
// else's recipe is only what was fetched.
const recipe = computed(() => {
  const own = recipes.get(props.id)
  if (own) return own
  return fetched.value?.id === props.id ? fetched.value : null
})
// Only an own recipe can be changed; the store holds only those.
const own = computed(() => recipes.get(props.id) !== null)
// Only a draft that changes the recipe: one opened and left as it was is
// no unsaved change.
const draft = computed(() => {
  const held = recipes.draft(props.id)
  return held && draftChanges(held, recipes.get(props.id)) ? held : null
})

const summary = computed(() => {
  const r = recipe.value!
  const parts = [t('recipes.list.servings', { count: r.servings })]
  if (r.durationMinutes !== null) parts.push(durationText(r.durationMinutes))
  return parts.join(' · ')
})

const tags = computed(() => {
  const r = recipe.value!
  const chosen = classificationsOf(contentOf(r)).map((c) => t(`recipes.tags.${c.key}.${c.value}`))
  return [...chosen, t(`recipes.editor.visibility.${r.visibility}`)].join(' · ')
})

// The ingredients under the step that needs them; those of no step first.
const groups = computed(() => {
  const r = recipe.value!
  const steps = [null, ...r.steps.map((_, i) => i + 1)]
  return steps
    .map((step) => ({ step, rows: r.ingredients.filter((i) => (i.step ?? null) === step) }))
    .filter((g) => g.rows.length > 0)
})

// "gewaschen, optional" after the name.
function extraOf(row: RecipeIngredient): string {
  const optional = row.optional ? t('recipes.editor.ingredient.optional') : null
  return [row.note, optional].filter(Boolean).join(', ')
}

function askDelete() {
  toDelete.value = recipe.value
  deleting.value = true
}

function toList() {
  rememberDeletedRecipe(props.id)
  void backOrReplace(router, { name: 'recipes' })
}
</script>

<template>
  <AppFrame section="recipes">
    <div class="read">
      <header class="bar">
        <RouterLink class="back" :to="{ name: 'recipes' }" :aria-label="t('recipes.read.back')">
          <span class="back-circle" aria-hidden="true">
            <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
          </span>
        </RouterLink>
        <h1 class="title">{{ recipe?.title ?? t('recipes.title') }}</h1>
      </header>

      <main class="content">
        <template v-if="!leaving">
          <div v-if="draft" class="draft">
            <span>{{ t('recipes.read.draft') }}</span>
            <RouterLink class="resume" :to="{ name: 'recipe-edit', params: { id } }">
              {{ t('recipes.read.resume') }}
            </RouterLink>
          </div>

          <template v-if="recipe">
            <div class="facts">
              <p class="summary">{{ summary }}</p>
              <p class="tags">{{ tags }}</p>
            </div>
            <div v-if="own" class="actions">
              <RouterLink class="edit press-sticker" :to="{ name: 'recipe-edit', params: { id } }">
                <BaseIcon class="action-icon" name="pencil" :size="18" :stroke-width="2.75" />
                {{ t('recipes.read.edit') }}
              </RouterLink>
              <button type="button" class="delete" @click="askDelete">
                <BaseIcon class="action-icon" name="trash" :size="18" :stroke-width="2.5" />
                {{ t('recipes.read.delete') }}
              </button>
            </div>

            <section class="card">
              <h2>{{ t('recipes.read.ingredients') }}</h2>
              <template v-for="group in groups" :key="group.step ?? 'none'">
                <h3 v-if="group.step !== null">{{ t('recipes.read.step', { n: group.step }) }}</h3>
                <ul class="ingredients">
                  <li v-for="(row, i) in group.rows" :key="i">
                    <span class="quantity">{{ quantityText(row, format) }}</span
                    >{{ ' '
                    }}<span>
                      {{ row.name }}
                      <span v-if="extraOf(row)" class="extra">{{ extraOf(row) }}</span>
                    </span>
                  </li>
                </ul>
              </template>
            </section>

            <section v-if="recipe.steps.length > 0" class="card">
              <h2>{{ t('recipes.read.steps') }}</h2>
              <ol class="steps">
                <li v-for="(text, i) in recipe.steps" :key="i">{{ text }}</li>
              </ol>
            </section>
          </template>

          <BaseLoadingState v-else-if="!done" :text="t('recipes.read.loading')" />

          <BaseLoadError
            v-else-if="failedCode && failedCode !== ERROR_CODE_NETWORK"
            :title="t('recipes.read.loadFailed')"
            :message="failedText"
            @retry="load"
          />

          <div v-else class="missing" role="alert">
            <p>{{ failedCode ? t('recipes.read.unavailable') : t('recipes.read.gone') }}</p>
            <RouterLink :to="{ name: 'recipes' }">{{ t('recipes.read.toList') }}</RouterLink>
          </div>
        </template>
      </main>
    </div>
    <RecipeDeleteDialog
      v-if="toDelete"
      v-model:open="deleting"
      :recipe="toDelete"
      @deleted="toList"
    />
  </AppFrame>
</template>

<style scoped>
.read {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
}

.bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: calc(var(--space-2) + env(safe-area-inset-top)) var(--space-4) var(--space-4) 0.875rem;
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.back {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: var(--radius-full);
  color: inherit;
}

.back-circle {
  display: grid;
  place-items: center;
  width: 2.375rem;
  height: 2.375rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid currentColor;
  border-radius: var(--radius-full);
}

.title {
  margin: 0;
  min-width: 0;
  font-size: 1.75rem;
  font-weight: var(--font-weight-black);
  line-height: 2.0625rem;
  letter-spacing: -0.03em;
  overflow-wrap: break-word;
  hyphens: auto;
}

.content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: 40rem;
  box-sizing: border-box;
  margin: 0 auto;
  padding: var(--space-5) var(--space-4) var(--space-8);
}

.draft {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: 0.625rem 0.625rem 0.625rem 0.875rem;
  border-radius: 1.125rem;
  background: var(--color-muted-bg);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}

.draft span {
  flex: 1 1 10rem;
}

.resume {
  flex: none;
  display: flex;
  align-items: center;
  min-height: var(--size-touch);
  box-sizing: border-box;
  margin-left: auto;
  padding: 0 var(--space-4);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: var(--font-weight-black);
  text-decoration: none;
}

/* "Weiterschreiben", "Bearbeiten" and "Löschen" are never wider than the
   page: at a large font on a small phone the word breaks (with a hyphen
   where the browser can) instead of widening the page. */
.resume,
.edit,
.delete {
  max-width: 100%;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.action-icon {
  flex: none;
}

.facts p {
  margin: 0;
  font-weight: var(--font-weight-bold);
}

.tags {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.edit,
.delete {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-5) 0 var(--space-4);
  border-radius: var(--radius-full);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  text-decoration: none;
  cursor: pointer;
}

.edit {
  border: var(--border-width-md) solid var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
}

.delete {
  border: var(--border-width-sm) solid var(--color-danger-text);
  background: transparent;
  color: var(--color-danger-text);
}

.card {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4) var(--space-4);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.card h2 {
  margin: 0;
  font-size: 1.375rem;
  font-weight: var(--font-weight-black);
  overflow-wrap: break-word;
  hyphens: auto;
}

.card h3 {
  margin: var(--space-2) 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.ingredients {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ingredients li {
  display: grid;
  grid-template-columns: minmax(4.5rem, auto) 1fr;
  gap: var(--space-3);
  padding: var(--space-1-5) 0;
  border-top: 1px solid var(--color-divider);
  overflow-wrap: anywhere;
}

.quantity {
  font-weight: var(--font-weight-black);
  text-align: right;
}

.extra {
  color: var(--color-text-muted);
}

/* A narrow card (a size container), as with a large font on the phone: the
   quantity column would leave the name a few letters, so quantity and name
   flow as text, as in the editor. A 320 px phone at 100 % (about 16rem)
   keeps the columns. */
@container (width < 15rem) {
  .ingredients li {
    display: block;
  }

  /* "500 g" stays together; quantities are short. The space after it (in
     the template) and the margin keep the gap of the columns. */
  .quantity {
    margin-right: var(--space-1);
    text-align: left;
    white-space: nowrap;
  }
}

.steps {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding-left: var(--space-6);
  line-height: 1.5;
  white-space: pre-line;
  overflow-wrap: break-word;
}

.steps li::marker {
  font-weight: var(--font-weight-black);
}

.missing {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  font-weight: var(--font-weight-bold);
}

.missing p {
  margin: 0;
}

.missing a {
  display: flex;
  align-items: center;
  min-height: var(--size-touch);
  color: var(--color-success);
  font-weight: var(--font-weight-black);
}

@media (min-width: 48rem) {
  /* The page top on the desktop: no green, no way back (the sidebar has it). */
  .bar {
    width: 100%;
    max-width: 40rem;
    box-sizing: border-box;
    margin: 0 auto;
    padding: 2.25rem var(--space-4) 0;
    border-radius: 0;
    background: none;
    color: var(--color-text);
  }

  .back {
    display: none;
  }

  .title {
    font-size: 2.75rem;
    line-height: 3.125rem;
  }
}
</style>
