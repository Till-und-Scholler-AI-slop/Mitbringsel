import { computed, ref, shallowRef, watch } from 'vue'

import { apiErrorCode } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe } from '@/types/api'

/**
 * The recipe a page shows, and where it comes from (#652). An own one follows
 * the store. Someone else's is what the server answered or, before that and
 * offline, what the store still has of it: the copy of a saved one on this
 * device, or one opened a while ago in this tab (#453).
 *
 * The page holds that version itself: the store drops a copy as soon as the
 * recipe is not for this user any more, but a recipe that is open stays until
 * the page is left (ADR 0016, addendum #652). `noLongerShared` says so then.
 * Only the server knows that, so it is asked when the collection stops naming
 * the recipe. A copy that merely went proves nothing: the user may have taken
 * the bookmark away on another device.
 */
export function useShownRecipe(id: () => string) {
  const recipes = useRecipesStore()
  const auth = useAuthStore()

  /** The last recipe the server answered, own or not. */
  const fetched = shallowRef<Recipe | null>(null)
  /** The last version the store had of it, if it is someone else's. */
  const copy = shallowRef(recipes.heldRecipe(id()))
  /** The server said that the recipe does not exist (for this user). */
  const gone = ref(false)
  const done = ref(false)
  const failedCode = ref<string | null>(null)

  watch(
    () => recipes.heldRecipe(id()),
    (current) => {
      if (current) copy.value = current
    },
  )

  /** Forgets all of it, for another ID. */
  function reset() {
    fetched.value = null
    copy.value = recipes.heldRecipe(id())
    gone.value = false
    done.value = false
    failedCode.value = null
  }

  /**
   * Asks the server. A failure says nothing about the recipe, so what is
   * shown stays. An answer for an ID the page no longer shows is dropped.
   */
  async function load() {
    const asked = id()
    let result: Recipe | null = null
    let code: string | null = null
    // Again after a failure: loading, until the answer says otherwise.
    done.value = false
    try {
      result = await recipes.fetch(asked)
    } catch (err) {
      code = apiErrorCode(err)
    }
    if (asked !== id()) return
    if (!code) gone.value = result === null
    if (result) fetched.value = result
    failedCode.value = code
    done.value = true
  }

  const recipe = computed<Recipe | null>(
    () =>
      recipes.get(id()) ?? [fetched.value, copy.value].find((held) => held?.id === id()) ?? null,
  )
  // Only an own recipe can be changed; the store holds only those.
  const own = computed(() => recipes.get(id()) !== null)
  // Not just "not own": an own one deleted here leaves the store a moment
  // before the page moves on, and after signing out the store is empty before
  // the login page is there.
  const foreign = computed(
    () =>
      !own.value &&
      auth.user !== null &&
      recipe.value !== null &&
      recipe.value.author.id !== auth.user.id,
  )
  const noLongerShared = computed(() => foreign.value && gone.value)

  const summary = computed(() => recipes.collection.find((s) => s.id === id()))
  const unnamed = computed(() => recipes.collectionStatus === 'ready' && !summary.value)
  // It was taken back while it is open, or shared again.
  watch(unnamed, (now) => {
    if ((foreign.value || gone.value) && now !== gone.value) void load()
  })
  // Also when the bookmark was changed on another device.
  watch(
    () => summary.value?.saved,
    (saved) => {
      if (saved !== undefined) setBookmark(saved)
    },
  )

  /** Whether the recipe is bookmarked; the rest of the page stays as it is. */
  function setBookmark(saved: boolean) {
    for (const held of [fetched, copy]) {
      if (held.value && held.value.saved !== saved) held.value = { ...held.value, saved }
    }
  }

  return { recipe, own, foreign, noLongerShared, done, failedCode, reset, load, setBookmark }
}
