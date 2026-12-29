<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRouter } from 'vue-router'

import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeActions from '@/components/recipes/RecipeActions.vue'
import RecipeAddToList from '@/components/recipes/RecipeAddToList.vue'
import RecipeCopyButton from '@/components/recipes/RecipeCopyButton.vue'
import RecipeDeleteDialog from '@/components/recipes/RecipeDeleteDialog.vue'
import RecipeDraftHint from '@/components/recipes/RecipeDraftHint.vue'
import RecipeFacts from '@/components/recipes/RecipeFacts.vue'
import RecipeImageMark from '@/components/recipes/RecipeImageMark.vue'
import RecipeImageWaiting from '@/components/recipes/RecipeImageWaiting.vue'
import RecipePicture from '@/components/recipes/RecipePicture.vue'
import RecipeSaveButton from '@/components/recipes/RecipeSaveButton.vue'
import RecipeSlip from '@/components/recipes/RecipeSlip.vue'
import RecipeSteps from '@/components/recipes/RecipeSteps.vue'
import RecipeTitleTag from '@/components/recipes/RecipeTitleTag.vue'
import RecipeTopBar from '@/components/recipes/RecipeTopBar.vue'
import { useChosenServings } from '@/composables/useChosenServings'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useLeaveDeletedRecipe } from '@/composables/useLeaveDeletedRecipe'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { usePageReplace } from '@/composables/usePageReplace'
import { draftChanges } from '@/composables/useRecipeDraft'
import { useScrollRestore } from '@/composables/useScrollRestore'
import { useWaitingImage, useWaitingImageFocus } from '@/composables/useWaitingImage'
import { backOrReplace } from '@/router/historyNav'
import { apiErrorCode, ERROR_CODE_NETWORK } from '@/services/api/client'
import { rememberDeletedRecipe, wasDeletedHere } from '@/services/deletedRecipes'
import { useAuthStore } from '@/stores/auth'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe } from '@/types/api'

// /recipes/:id, the view of a saved recipe (A7 of #285, boards
// "rezepte-ansicht-d-*"): picture and title, the slip with the ingredients
// for a chosen number of servings and the steps; changing and deleting an
// own one, and a hint when this device holds unsaved changes; bookmarking
// and copying someone else's (A11); putting any with ingredients on a list
// (#460). One column on the phone and beside the
// sidebar; from 68.75rem (1100px) on the slip stands right of the rest.
// Every part exists once in all of them, so the chosen servings survive a
// change of the window's width. It loads the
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
const auth = useAuthStore()
const recipes = useRecipesStore()
const replacePage = usePageReplace()
const leaveDeleted = useLeaveDeletedRecipe()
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
// Picture and title: once they are scrolled away the bar shows the title.
const head = ref<HTMLElement | null>(null)
// With the sidebar (AppFrame) the actions stand below the title instead of
// in the bar at the top, which does not stay while the page scrolls.
const desktop = useMediaQuery('(min-width: 48rem)')
const actionsPlace = ref<HTMLElement | null>(null)
// "Auf die Liste" has its own place there: moving in after the others, it
// would stand behind them.
const addPlace = ref<HTMLElement | null>(null)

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
// How many servings the amounts are shown for. The choice stays with this
// entry of the browser's history: coming back brings it back, opening the
// recipe again starts from what the recipe says (#538).
const servings = useChosenServings(() => props.id, recipe)
// Back to where the page was: only once there is a recipe to scroll. Someone
// else's always loads first, an own one after a reload.
useScrollRestore(
  () => props.id,
  () => recipe.value !== null,
)
// Only an own recipe can be changed; the store holds only those.
const own = computed(() => recipes.get(props.id) !== null)
// Only someone else's recipe can be bookmarked and copied. Not just "not
// own": an own one deleted here leaves the store a moment before the page
// moves on, and after signing out the store is empty before the login page
// is there.
const foreign = computed(
  () =>
    !own.value &&
    auth.user !== null &&
    recipe.value !== null &&
    recipe.value.author.id !== auth.user.id,
)
// What can go on a list; own, saved or not does not matter.
const addable = computed(() =>
  !leaving.value && recipe.value && recipe.value.ingredients.length > 0 ? recipe.value : null,
)
// Only a draft that changes the recipe: one opened and left as it was is
// no unsaved change.
const draft = computed(() => {
  const held = recipes.draft(props.id)
  return held && draftChanges(held, recipes.get(props.id)) ? held : null
})

// The picture: of an own recipe with the change this device has not sent yet
// (its mark on the picture, its card below).
const waitingImage = useWaitingImage(() => props.id)
const imageStatus = waitingImage.status
const picture = computed(() =>
  own.value
    ? recipes.shownImage(props.id)
    : { image: recipe.value?.image ?? null, files: undefined },
)
const waitingParts = ref<InstanceType<typeof RecipeImageWaiting> | null>(null)
useWaitingImageFocus(
  waitingImage,
  () => waitingParts.value?.firstButton() ?? head.value?.querySelector('h1') ?? null,
)

// Kept in what was fetched, so the page stays as it is.
function onBookmark(saved: boolean) {
  if (fetched.value) fetched.value = { ...fetched.value, saved }
}

function askDelete() {
  toDelete.value = recipe.value
  deleting.value = true
}

// The sheet gives the focus back to its button. If the recipe went away
// meanwhile, there is none: the focus goes to the only thing left to do.
const wayOut = ref<ComponentPublicInstance | null>(null)
function focusWayOut() {
  const link: unknown = wayOut.value?.$el
  if (link instanceof HTMLElement) link.focus()
}

function toList() {
  rememberDeletedRecipe(props.id)
  void backOrReplace(router, { name: 'recipes' })
}
</script>

<template>
  <AppFrame section="recipes" :bottom-bar="addable !== null">
    <div class="read">
      <RecipeTopBar
        :title="recipe?.title ?? ''"
        :title-element="desktop ? null : head"
        :photo="picture.image !== null"
      >
        <RecipeActions
          v-if="own && !leaving"
          :recipe-id="id"
          :place="desktop ? actionsPlace : null"
          @delete="askDelete"
        />
        <template v-else-if="recipe && foreign">
          <RecipeSaveButton
            :key="recipe.id"
            :recipe="recipe"
            :place="desktop ? actionsPlace : null"
            @change="onBookmark"
          />
          <RecipeCopyButton :recipe="recipe" :place="desktop ? actionsPlace : null" />
        </template>
      </RecipeTopBar>

      <main :class="['content', { 'content--recipe': recipe }]">
        <template v-if="!leaving">
          <!-- Every other state speaks for itself; the page keeps its h1. -->
          <h1 v-if="!recipe" class="sr-only">{{ t('recipes.title') }}</h1>

          <div v-if="recipe || draft" class="intro">
            <template v-if="recipe">
              <div ref="head" class="head">
                <div :class="['picture', { 'picture--photo': picture.image }]">
                  <RecipePicture
                    :recipe-id="recipe.id"
                    :title="recipe.title"
                    :image="picture.image"
                    :files="picture.files"
                    size="head"
                  />
                  <RecipeImageMark
                    v-if="own && imageStatus"
                    class="picture-mark"
                    large
                    :mark="imageStatus.mark"
                    :upload="waitingImage.kind.value === 'new'"
                    :progress="imageStatus.progress"
                    :cancelable="waitingImage.state.value !== 'sending'"
                    @cancel="waitingImage.cancel"
                  />
                </div>
                <RecipeTitleTag :title="recipe.title" :lang="recipe.locale" />
              </div>
              <RecipeFacts :recipe="recipe" :own="own" />
              <!-- Where the actions in the bar at the top stand on the desktop. -->
              <div v-if="own || foreign || addable" class="actions-place">
                <div ref="addPlace" class="place" />
                <div ref="actionsPlace" class="place" />
              </div>
            </template>

            <RecipeImageWaiting
              v-if="own && recipe"
              ref="waitingParts"
              :recipe="recipe"
              :waiting="waitingImage"
            />
            <RecipeDraftHint v-if="draft" :recipe-id="id" />
          </div>

          <template v-if="recipe">
            <RecipeSlip v-model:servings="servings" class="slip-area" :recipe="recipe" />
            <RecipeSteps
              v-if="recipe.steps.length > 0"
              class="steps-area"
              :steps="recipe.steps"
              :lang="recipe.locale"
            />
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
            <RouterLink ref="wayOut" :to="{ name: 'recipes' }">
              {{ t('recipes.read.toList') }}
            </RouterLink>
          </div>
        </template>
      </main>

      <!-- Always there, also once the recipe is gone: its sheet may be open. -->
      <RecipeAddToList
        v-model:servings="servings"
        :key="id"
        :recipe="addable"
        :place="desktop ? addPlace : null"
        @closed="focusWayOut"
      />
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
  max-width: 40rem;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
}

.content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1.125rem;
  box-sizing: border-box;
  padding: 0 var(--space-3) max(var(--space-8), env(safe-area-inset-bottom));
}

.intro {
  display: flex;
  flex-direction: column;
  gap: 1.125rem;
  min-width: 0;
}

.actions-place {
  display: none;
}

/* What gets the focus stays clear of the bars at the top and the bottom. */
.content :deep(:is(a, button)) {
  scroll-margin-top: calc(5rem + env(safe-area-inset-top));
  scroll-margin-bottom: calc(var(--size-quick-add-bar) + env(safe-area-inset-bottom));
}

.head {
  margin-bottom: var(--space-1);
}

/* As high as on the board at 390px, then it grows with the page. The width
   is set, or the least height would widen it on a smaller phone. */
.picture {
  position: relative;
  width: 100%;
  aspect-ratio: 366 / 184;
  min-height: 184px;
  box-sizing: border-box;
  overflow: hidden;
  border: var(--border-width-lg) solid var(--color-on-accent);
  border-radius: 28px;
  box-shadow: 0 5px 0 var(--color-shadow);
}

/* As on its board, clear of the round corner. */
.picture-mark {
  position: absolute;
  top: 10px;
  left: 10px;
  max-width: calc(100% - 20px);
}

/* A photo gets more height on the phone (board "rezepte-ansicht-d-fremd"),
   also while it loads or cannot be loaded, so nothing moves. */
@media (width < 48rem) {
  .picture--photo {
    min-height: 236px;
  }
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

/* Beside the sidebar (AppFrame), in the frame of the recipes area. */
@media (min-width: 48rem) {
  .read {
    /* 40rem and the space at both sides. */
    max-width: 44rem;
  }

  .content {
    gap: 2.125rem;
    padding-inline: var(--space-8);
    padding-bottom: max(3.5rem, env(safe-area-inset-bottom));
  }

  /* Nothing stays there that could hide it. */
  .content :deep(:is(a, button)) {
    scroll-margin-block: var(--space-4);
  }

  .intro {
    gap: 1.375rem;
  }

  .head {
    margin-bottom: 0;
    /* The title is sized by the width of the picture (RecipeTitleTag). */
    container-type: inline-size;
  }

  .picture {
    border-radius: 34px;
  }

  .actions-place {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
    padding: 0 var(--space-1);
  }

  /* One row: the buttons wrap as if they stood in it directly. */
  .place {
    display: contents;
  }
}

/* From about 1100px on there is room for the slip beside the rest. */
@media (min-width: 68.75rem) {
  .read {
    max-width: 70rem;
  }

  /* A long slip beside few steps must not push them down: the second row
     takes what it is higher. */
  .content--recipe {
    display: grid;
    grid-template:
      'intro slip' auto
      'steps slip' 1fr
      / minmax(0, 8fr) minmax(20.5rem, 5fr);
    column-gap: var(--space-10);
    align-items: start;
  }

  .intro {
    grid-area: intro;
  }

  .slip-area {
    grid-area: slip;
  }

  .steps-area {
    grid-area: steps;
  }
}
</style>
