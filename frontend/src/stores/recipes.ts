import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'

import { ApiError, apiErrorCode, ERROR_CODE_NETWORK } from '@/services/api/client'
import { MAX_RECIPES_PER_GET, recipesService, type RecipesService } from '@/services/api/recipes'
import {
  contentOf,
  emptyRecipeContent,
  sameContent,
  type CopiedImage,
  type RecipeDraft,
} from '@/services/recipeContent'
import { draftChanges, draftChangesText, unchangedFrom } from '@/services/recipeEditor'
import { newerImage } from '@/services/recipeImage'
import type { ImageCrop, ImageEntry } from '@/services/recipeImageChange'
import type { RecipeOrigin, RecipeTitle } from '@/services/recipeOrigin'
import type { ShrunkPhoto } from '@/services/shrinkPhoto'
import { localData, type LocalData } from '@/services/storage/localData'
import { createPersistQueue } from '@/services/storage/persistQueue'
import { liveSocket, type LiveSocket, type ServerEvents } from '@/services/sync/socket'
import { uuidv7 } from '@/services/sync/uuidv7'
import { useAuthStore } from '@/stores/auth'
import { createOpenedRecipes } from '@/stores/openedRecipes'
import {
  createRecipeImages,
  type DraftImage,
  type ImageResult,
  type RecipeImagesLocal,
  type ShownImage,
} from '@/stores/recipeImages'
import { createSavedRecipes, type Asked, type SavedRecipesLocal } from '@/stores/savedRecipes'
import { newerByServerSeq, unsubscribeOnDispose, type LoadStatus } from '@/stores/storeHelpers'
import type {
  ApiErrorCode,
  CreateRecipeRequest,
  Recipe,
  RecipeContent,
  RecipeImage,
  RecipeImageState,
  RecipeSummary,
} from '@/types/api'

export type { RecipeDraft } from '@/services/recipeContent'

/**
 * How saving a draft went. `kind` tells the cases apart, so after
 * `if (r.kind === 'conflict')` TypeScript knows that `r.current` is there.
 * In every case but `saved` the draft stays.
 */
export type SaveResult =
  /**
   * Stored on the server; the draft is gone (unless it changed meanwhile).
   * `image` is there if an image waits: it is being sent now, the recipe
   * does not wait for it. `textFromElsewhere`: the draft only changed the
   * image, and `recipe` has another text than the version it was based on,
   * saved elsewhere at `recipe.updatedAt`.
   * `imageMissing`: a copy that was to take the image of the original along
   * was created without it.
   */
  | {
      kind: 'saved'
      recipe: Recipe
      image?: Promise<ImageResult>
      imageMissing?: true
      textFromElsewhere?: true
    }
  /** No network or a timeout: nothing is sent later on its own. */
  | { kind: 'offline' }
  /** Saved elsewhere since the draft started; `current` is the newest version. */
  | { kind: 'conflict'; current: Recipe }
  /** Deleted elsewhere; keepAsNew(id) turns the draft into a new recipe. */
  | { kind: 'gone' }
  /** Refused by the server, e.g. a validation error or TOO_MANY_RECIPES. */
  | { kind: 'rejected'; code: string }
  /** There is no draft with this ID (any more), e.g. after discardDraft. */
  | { kind: 'noDraft' }

export interface SaveOptions {
  /**
   * After a conflict: the serverSeq of the version the user saw
   * (`current.serverSeq`), which the draft replaces. If it changed again
   * since, the result is a new conflict, not a blind overwrite.
   */
  overwrite?: number
  /**
   * The version the draft is based on, if the caller still has it (the
   * editor does): this store only holds the newest one. It tells whether the
   * draft only changes the image.
   */
  base?: Recipe | null
}

/** One entry of the user's own recipes: a saved recipe, a draft, or both. */
export interface MineEntry {
  id: string
  /** The recipe as the server stored it; null for a draft never saved. */
  recipe: Recipe | null
  /** The unsaved changes on this device, if any. */
  draft: RecipeDraft | null
}

/** The part of the local storage the recipes store uses. */
export type RecipesLocal = Pick<
  LocalData,
  | 'readRecipes'
  | 'writeRecipes'
  | 'readRecipeDrafts'
  | 'writeRecipeDraft'
  | 'removeRecipeDraft'
  | 'readRecipeTitles'
  | 'writeRecipeTitles'
> &
  RecipeImagesLocal &
  SavedRecipesLocal &
  Partial<Pick<LocalData, 'onOpenedLate'>>

/** The live connection. The part about its status is optional, for tests. */
type RecipesEvents = ServerEvents & Partial<Pick<LiveSocket, 'status' | 'onStatusChange'>>

/** How old the last successful sync may be before syncIfStale() syncs again (ADR 0016). */
export const COLLECTION_MAX_AGE_MS = 60_000

/** How far the clock of this device may be off, compared with times of the server (findTitles). */
export const TITLE_CLOCK_SKEW_MS = 5 * 60_000

const RECIPE_OUTDATED: ApiErrorCode = 'RECIPE_OUTDATED'
const RECIPE_NOT_FOUND: ApiErrorCode = 'RECIPE_NOT_FOUND'
// The persistQueue key of the own recipes; drafts have one key each.
const RECIPES_KEY = 'recipes'
const TITLES_KEY = 'titles'
const draftKey = (id: string) => `draft:${id}`
// Older than any draft on the device.
const LONG_AGO = new Date(0).toISOString()

function isOffline(err: unknown): boolean {
  return err instanceof ApiError && err.code === ERROR_CODE_NETWORK
}

function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.code === RECIPE_NOT_FOUND
}

// A plain copy the editor cannot change afterwards. JSON, because the
// content may be a reactive proxy, which structuredClone refuses.
function copyOf<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
}

/** A bookmark set or taken away here: when, for the summary and as clock value. */
interface Bookmark {
  saved: boolean
  savedAt: string
  clock: number
}

// The summaries as the server would answer them after this change of a
// bookmark. A recipe that was only there for its bookmark leaves without it;
// one not in them yet comes with the next answer.
function withBookmark(
  summaries: RecipeSummary[],
  id: string,
  { saved, savedAt }: Bookmark,
): RecipeSummary[] {
  return summaries.flatMap((s) => {
    if (s.id !== id || s.saved === saved) return [s]
    const others = s.relations.filter((relation) => relation !== 'saved')
    if (saved) return [{ ...s, saved, savedAt, relations: [...others, 'saved'] }]
    return others.length > 0 ? [{ ...s, saved, savedAt: null, relations: others }] : []
  })
}

// When an entry was last changed: the newer of recipe and draft.
function changedAt(entry: MineEntry): number {
  return Math.max(
    entry.recipe ? Date.parse(entry.recipe.updatedAt) : 0,
    entry.draft ? Date.parse(entry.draft.updatedAt) : 0,
  )
}

/**
 * Keeps the user's own recipes and the drafts of this device, in memory
 * and in IndexedDB (`storage`), so they can be read and written offline
 * (docs/sync/client-recipes.md).
 *
 * Writing happens in drafts. A draft is only stored on this device; saving
 * sends it, and only when the user asks for it: there is no outbox and
 * nothing is sent later on its own. Recipes go through the API directly
 * (ADR 0016); no live events, the store compares serverSeq instead.
 *
 * The stored state is read once per user, by the first loadLocal(), sync(),
 * fetch() or startEdit(). It only fills in what the store does not hold yet
 * and never sets `ready`. On a user change (`currentUserId`) reset() drops everything,
 * writes not done yet and late answers.
 *
 * sync() also keeps the summaries of the whole collection (own, households'
 * and saved recipes) as `collection`, in memory only. On the device live the
 * own recipes and copies of the saved ones (savedRecipes.ts, a part of its
 * own). Of the others it keeps the names there and nothing else, so an item
 * can say offline which recipe it comes from (originOf). The ones opened last
 * stay in memory (openedRecipes.ts).
 * Membership and bookmarks decide what the collection
 * holds, so `groupChanged` and `groupRemoved` (from `events`) and setSaved()
 * sync again.
 *
 * What changes about the image of a recipe before the server has it lives in
 * a part of its own (recipeImages.ts), which is told here when a draft or a
 * recipe comes or goes.
 */
export function defineRecipesStore(
  service: RecipesService,
  currentUserId: () => string | null,
  storage: RecipesLocal = localData,
  events: RecipesEvents = liveSocket,
) {
  return defineStore('recipes', () => {
    const recipes = ref<Record<string, Recipe>>({})
    const drafts = ref<Record<string, RecipeDraft>>({})
    const status = ref<LoadStatus>('idle')
    const errorCode = ref<string | null>(null)
    // The summaries of the last collection answer; never stored on the device.
    // The own entries in it go stale between two syncs: the own recipes come
    // from recipes and drafts (mine), never from here. status and
    // collectionStatus change together, so "own there, households loading" is
    // own recipes present while collectionStatus is 'loading'.
    const collection = ref<RecipeSummary[]>([])
    const collectionStatus = ref<LoadStatus>('idle')

    // Bumped on reset: answers of an older generation are dropped.
    let generation = 0
    // Counts local changes, so sync() can tell which happened while it ran.
    let clock = 0
    // When a recipe was last stored or removed by this store (clock value).
    const changedAtClock = new Map<string, number>()
    // Recipes and drafts changed here before the stored state was read:
    // the stored state must not bring back an older version.
    const touchedRecipes = new Set<string>()
    const touchedDrafts = new Set<string>()
    // The drafts here that hold a change: what the device has to store.
    const changedDrafts = new Set<string>()
    // Counts changes per draft, so a save can tell whether the draft changed
    // while it was on the way.
    const draftRevisions = new Map<string, number>()
    // One running save per draft ID; a second tap gets the same promise.
    const saving = new Map<string, Promise<SaveResult>>()
    // Drafts an editor shows (holdDraft), counted per ID: sync() leaves them.
    // reset() keeps it: each editor releases its own hold when it goes away.
    const heldOpen = new Map<string, number>()
    // Of these, the ones the device has a newer draft of (mergeStoredDrafts).
    const newerOnDevice = new Set<string>()
    let restoring: Promise<void> | null = null
    let syncing: Promise<void> | null = null
    // Date.now() when the last sync succeeded; null before the first one.
    let syncedAt: number | null = null
    // The sync queued after a running one by syncAfterChange().
    let resyncing: Promise<void> | null = null
    // The last request per recipe that sets or takes away its bookmark;
    // resolves when it is done, also after a failure.
    const bookmarking = new Map<string, Promise<void>>()
    // Bookmarks changed here, until an answer asked for afterwards has them.
    const bookmarks = new Map<string, Bookmark>()
    // Own recipes this tab learned were deleted elsewhere (another device or
    // tab), for an editor that still shows one (#409). Only in memory: after
    // a reload, sync() finds them again by their drafts.
    const goneElsewhere = ref(new Set<string>())
    // Own recipes known to be gone without that mark (deleted in this tab, or
    // kept as a new one): their items come from no recipe.
    const deletedHere = ref(new Set<string>())
    // The names of others' recipes as the device had them, until the first
    // answer of the server replaces them (then null).
    const storedTitles = shallowRef<RecipeTitle[] | null>(null)
    // When the sync that brought the names of the server began, and when the
    // user last left a household (clock values, 0: never). Names from before
    // that must not be on the device any more.
    let titlesAskedAt = 0
    let householdLeftAt = 0
    // The time of titlesAskedAt (Date.now()), to compare with items.
    let titlesAskedTime = 0
    // Recipes nobody here knew and the server was asked for (findTitles).
    const askedTitles = new Set<string>()
    // Until both say so, a missing name does not mean that the user cannot
    // read the recipe (originOf): the device was read, and it had names or
    // there is no first answer of the server to wait for.
    const localRead = ref(false)
    const awaitingTitles = ref(events.status !== 'offline')

    // Told how sending an image went (onImageResult).
    const imageListeners = new Set<(id: string, result: ImageResult) => void>()

    // The saved recipes of others on this device.
    const savedCopies = createSavedRecipes(service, storage, {
      currentUserId,
      tick: () => ++clock,
    })
    // The recipes of others opened last, in memory only.
    const openedRecipes = createOpenedRecipes()

    const persistQueue = createPersistQueue()
    // Recipes whose stored copy has to be written or removed.
    const dirtyRecipes = new Set<string>()

    const images = createRecipeImages(service, storage, {
      currentUserId,
      serverImage(id) {
        const taken: Partial<RecipeImageState> = { image: copiedImage(id)?.image }
        const { image = null, imageSeq = 0 } = toRaw(recipes.value[id]) ?? taken
        return { image: copyOf(image), imageSeq }
      },
      copySource: (id) => copiedImage(id)?.original,
      adoptImage,
      async recipeGone(id) {
        const started = generation
        // A draft another tab writes keeps the photo as well, also if it
        // cannot be read (null).
        const stored = await readStoredDraft(id)
        if (started !== generation) return
        const draftStays = drafts.value[id] !== undefined || stored !== undefined
        if (recipes.value[id]) dropRecipe(id, draftStays)
        goneElsewhere.value.add(id)
      },
      sendingEnded(id, result) {
        for (const listener of [...imageListeners]) listener(id, result)
      },
      // Another tab did it, or a change here (changeDraftImage then also
      // stores the draft).
      draftImageChanged(id) {
        const held = drafts.value[id]
        if (held) drafts.value[id] = withImageChange(toRaw(held))
      },
    })

    // The image a draft takes along from the original (startCopy). Not once
    // the recipe exists: then it has an image of its own, or none.
    function copiedImage(id: string): CopiedImage | undefined {
      const draft = drafts.value[id]
      return draft?.baseSeq === null && !recipes.value[id] ? draft.copiedImage : undefined
    }

    // Which change of the image a draft has is only decided there, never by
    // the draft: two tabs write drafts over each other, and what one of them
    // says about the image may be old. So it is set whenever a draft comes
    // in here, and not stored with it.
    function withImageChange(draft: RecipeDraft): RecipeDraft {
      return { ...draft, imageChange: images.draftChange(draft.id) }
    }

    function reset() {
      generation++
      images.reset()
      savedCopies.reset()
      openedRecipes.reset()
      recipes.value = {}
      drafts.value = {}
      status.value = 'idle'
      errorCode.value = null
      collection.value = []
      collectionStatus.value = 'idle'
      syncedAt = null
      resyncing = null
      changedAtClock.clear()
      touchedRecipes.clear()
      touchedDrafts.clear()
      changedDrafts.clear()
      newerOnDevice.clear()
      draftRevisions.clear()
      saving.clear()
      bookmarking.clear()
      bookmarks.clear()
      restoring = null
      syncing = null
      dirtyRecipes.clear()
      persistQueue.clear()
      goneElsewhere.value.clear()
      deletedHere.value.clear()
      storedTitles.value = null
      titlesAskedAt = 0
      householdLeftAt = 0
      titlesAskedTime = 0
      askedTitles.clear()
      localRead.value = false
      awaitingTitles.value = events.status !== 'offline'
    }

    watch(currentUserId, reset)

    // ---- Storage ----

    // Writes the recipes of `ids` as they are now (or removes them), all
    // changes of one task in one transaction.
    function persistRecipes(ids: Iterable<string>) {
      const userId = currentUserId()
      if (!userId) return
      for (const id of ids) dirtyRecipes.add(id)
      persistQueue.schedule(RECIPES_KEY, () => {
        const put: Recipe[] = []
        const removed: string[] = []
        for (const id of dirtyRecipes) {
          const recipe = recipes.value[id]
          if (recipe) put.push(toRaw(recipe))
          else removed.push(id)
        }
        dirtyRecipes.clear()
        return storage.writeRecipes(userId, put, removed)
      })
    }

    function persistDraft(id: string) {
      const userId = currentUserId()
      if (!userId) return
      persistQueue.schedule(draftKey(id), () => {
        const draft = drafts.value[id]
        return draft
          ? storage.writeRecipeDraft(userId, { ...toRaw(draft), imageChange: undefined })
          : storage.removeRecipeDraft(userId, id)
      })
    }

    // Writes the names of others' recipes as the server gave them; none if
    // the user left a household since that answer was asked for.
    function persistTitles() {
      const userId = currentUserId()
      if (!userId) return
      persistQueue.schedule(TITLES_KEY, () =>
        storage.writeRecipeTitles(
          userId,
          titlesAskedAt > householdLeftAt ? foreignTitles.value : [],
        ),
      )
    }

    // Text and image have a number each (serverSeq, imageSeq): the newer one
    // of both stays, so a late answer brings back neither.
    function setRecipe(recipe: Recipe) {
      const held = toRaw(recipes.value[recipe.id])
      recipes.value[recipe.id] = { ...newerByServerSeq(held, recipe), ...newerImage(held, recipe) }
      // The server just delivered it, so it exists: a mark was a false alarm.
      goneElsewhere.value.delete(recipe.id)
      touchedRecipes.add(recipe.id)
      changedAtClock.set(recipe.id, ++clock)
      persistRecipes([recipe.id])
      images.noticeServer(recipe.id, recipe)
    }

    // Takes over the image an answer names for an own recipe, if it is newer
    // than the one held. A new image does not change the serverSeq, so
    // nothing else would load it. An older one counts only if it was asked
    // for while this one was held (`heldSeq`): the server went back.
    function adoptImage(id: string, server: RecipeImageState, heldSeq?: number) {
      images.noticeServer(id, server)
      const held = toRaw(recipes.value[id])
      if (!held || held.imageSeq === server.imageSeq) return
      if (held.imageSeq > server.imageSeq && held.imageSeq !== heldSeq) return
      const { image, imageSeq } = server
      recipes.value[id] = { ...held, image, imageSeq }
      persistRecipes([id])
    }

    // The image that waited goes too; a photo stays with a draft that stays.
    function dropRecipe(id: string, draftStays = drafts.value[id] !== undefined) {
      changeDraftImage(id, () => images.dropRecipe(id, draftStays))
      delete recipes.value[id]
      touchedRecipes.add(id)
      changedAtClock.set(id, ++clock)
      persistRecipes([id])
    }

    function setDraft(draft: RecipeDraft, persist: boolean) {
      drafts.value[draft.id] = withImageChange(draft)
      touchedDrafts.add(draft.id)
      newerOnDevice.delete(draft.id)
      draftRevisions.set(draft.id, (draftRevisions.get(draft.id) ?? 0) + 1)
      if (!persist) return
      changedDrafts.add(draft.id)
      persistDraft(draft.id)
    }

    // Runs a change of the images. If the draft of `id` has another image
    // then, that is a change of the draft, stored like any other.
    function changeDraftImage(id: string, change: () => void) {
      const before = images.draftChange(id)
      change()
      const held = drafts.value[id]
      if (!held || images.draftChange(id) === before) return
      setDraft({ ...toRaw(held), updatedAt: new Date().toISOString() }, true)
    }

    function dropDraft(id: string) {
      images.dropDraft(id)
      delete drafts.value[id]
      changedDrafts.delete(id)
      newerOnDevice.delete(id)
      touchedDrafts.add(id)
      draftRevisions.set(id, (draftRevisions.get(id) ?? 0) + 1)
      persistDraft(id)
    }

    // The drafts as stored on this device, e.g. by another tab, and with
    // them the images. These last: a tab stores an image before the draft.
    // null if they cannot be read: that is not the same as none.
    async function readStoredDrafts(): Promise<RecipeDraft[] | null> {
      const userId = currentUserId()
      if (!userId) return null
      const stored = await storage.readRecipeDrafts(userId)
      await images.refresh()
      return stored && stored.map(withImageChange)
    }

    // A draft of a saved recipe that changes nothing yet.
    function draftFrom(recipe: Recipe): RecipeDraft {
      const now = new Date().toISOString()
      return {
        id: recipe.id,
        baseSeq: recipe.serverSeq,
        // For keepAsNew(), which creates the recipe again.
        copiedFromId: recipe.copiedFrom?.recipeId,
        content: contentOf(recipe),
        editor: null,
        createdAt: now,
        updatedAt: now,
      }
    }

    // The draft on the version `next`, with its text and the image of the
    // draft. Only for one that changes no word of the version it is based on:
    // any other one keeps its base, or saving it would replace the version of
    // the other device without a question.
    function onVersion(draft: RecipeDraft, next: Recipe): RecipeDraft {
      return { ...draft, baseSeq: next.serverSeq, content: contentOf(next) }
    }

    // undefined if there is none, null if that cannot be read.
    async function readStoredDraft(id: string): Promise<RecipeDraft | undefined | null> {
      const stored = await readStoredDrafts()
      return stored && stored.find((d) => d.id === id)
    }

    // The storage opened only now (#489): loadLocal() found nothing in it, and
    // it took none of the drafts written since. Per draft the newer one stays,
    // here and on the device. Drafts thrown away here meanwhile are not
    // removed there: what the device holds is one this tab never showed. A
    // draft an editor shows (holdDraft) is not replaced: the editor goes on
    // with its own content, which must not get the baseSeq of another draft.
    // Its first change replaces the one on the device, the last writer wins;
    // without one, that one is taken over when the editor goes away.
    // The recipes need nothing, the next sync() finds what is outdated.
    // The images merge by themselves (images.refresh(), in
    // readStoredDrafts()), before a draft here gets the key of one.
    async function mergeStoredDrafts() {
      const started = generation
      const stored = (await readStoredDrafts()) ?? []
      if (started !== generation) return
      const olderHere = new Set<string>()
      for (const draft of stored) {
        const here = changedDrafts.has(draft.id) ? drafts.value[draft.id] : undefined
        if (here && Date.parse(here.updatedAt) >= Date.parse(draft.updatedAt)) continue
        olderHere.add(draft.id)
        const shown = heldOpen.has(draft.id) ? drafts.value[draft.id] : undefined
        if (!shown) {
          setDraft(draft, false)
          continue
        }
        newerOnDevice.add(draft.id)
        // An unchanged one was opened after the draft on the device was
        // written, but must not count as newer: leaving the editor would throw
        // that one away (discardDraftUnlessNewerStored).
        if (!here) drafts.value[draft.id] = { ...toRaw(shown), updatedAt: LONG_AGO }
      }
      for (const id of changedDrafts) if (!olderHere.has(id)) persistDraft(id)
    }

    // The names of the device, unless they are outdated: the server was
    // faster, or the user has left a household.
    async function mergeStoredTitles() {
      const outdated = () => titlesAskedAt > 0 || householdLeftAt > 0
      if (outdated()) {
        persistTitles()
        return
      }
      const started = generation
      const userId = currentUserId()
      const stored = userId && (await storage.readRecipeTitles(userId))
      if (!stored || started !== generation || outdated()) return
      storedTitles.value = stored
      if (stored.length > 0) awaitingTitles.value = false
    }

    const stopListening = storage.onOpenedLate?.(() => {
      void mergeStoredDrafts()
      void mergeStoredTitles()
      void savedCopies.openedLate()
    })
    if (stopListening) unsubscribeOnDispose([stopListening])

    // Replaces an own recipe with the version the server has now (`next`),
    // or removes it if it is gone (`next` null). A draft of it can only be
    // judged before its base is replaced: afterwards nothing tells whether
    // it changes anything. So if the recipe moves on (a newer serverSeq) or
    // is gone, its draft goes too, when no editor shows it (holdDraft) and
    // it loses nothing: it is based on the version here and changes nothing
    // against it, or it already says what `next` says. startEdit() builds a
    // fresh one from the new version when needed. One that only changes the
    // image goes on with the new text instead (onVersion). Any other draft
    // stays as it is, base included, so a change never vanishes and saving
    // it leads to the conflict sheet.
    // `stored` is the draft as stored on the device: if another tab stored
    // a newer one, that one is judged instead of the one here. null: it
    // cannot be read. Then there may be one, and a photo that waited stays
    // for it.
    // Synchronous, so nothing changes between the check and the removal.
    function replaceOwnRecipe(
      id: string,
      next: Recipe | null,
      stored: RecipeDraft | undefined | null,
    ) {
      const previous = recipes.value[id]
      const here = drafts.value[id]
      let draftStays = here !== undefined || stored !== undefined
      const movesOn = !next || (previous !== undefined && next.serverSeq > previous.serverSeq)
      if (previous && here && movesOn && !heldOpen.has(id)) {
        const newer = stored && Date.parse(stored.updatedAt) > Date.parse(here.updatedAt)
        const judged = newer ? stored : here
        const onPrevious = judged.baseSeq === previous.serverSeq && !draftChanges(judged, previous)
        const saysNext = next !== null && judged.baseSeq !== null && !draftChanges(judged, next)
        if (onPrevious || saysNext) {
          dropDraft(id)
          draftStays = false
        } else if (
          next &&
          judged.baseSeq === previous.serverSeq &&
          !draftChangesText(judged, previous)
        ) {
          // Not setDraft(): the user changed nothing, so a save that is
          // running still finds the draft it sent (draftRevisions).
          drafts.value[id] = withImageChange(onVersion(judged, next))
          touchedDrafts.add(id)
          changedDrafts.add(id)
          persistDraft(id)
        }
      }
      if (next) {
        setRecipe(next)
      } else {
        dropRecipe(id, draftStays)
        goneElsewhere.value.add(id)
      }
    }

    /**
     * Reads the recipes and drafts stored on this device, once per user,
     * without the network; later calls get the same promise. They only fill
     * in what this store does not hold and did not change. The recipe list
     * uses it to show the stored state at once, before sync() answers. The
     * same goes for the copies of saved recipes.
     */
    function loadLocal(): Promise<void> {
      restoring ??= (async () => {
        const started = generation
        const userId = currentUserId()
        if (!userId) return
        const [storedRecipes, storedDrafts] = await Promise.all([
          storage.readRecipes(userId),
          storage.readRecipeDrafts(userId),
          images.refresh(),
          mergeStoredTitles(),
          savedCopies.restore(),
        ])
        if (started !== generation) return
        for (const recipe of storedRecipes ?? []) {
          if (!touchedRecipes.has(recipe.id)) recipes.value[recipe.id] = recipe
        }
        for (const draft of storedDrafts ?? []) {
          if (!touchedDrafts.has(draft.id)) drafts.value[draft.id] = withImageChange(draft)
        }
        // An image chosen for a draft that is not on the device: thrown away
        // in a tab that did not know of the image, or the app was closed
        // before the draft was stored. It must not lie there unseen.
        for (const id of images.ids()) {
          const recipe = recipes.value[id]
          if (!images.draftChange(id) || drafts.value[id] || !recipe) continue
          drafts.value[id] = withImageChange(draftFrom(toRaw(recipe)))
        }
        localRead.value = true
      })()
      return restoring
    }

    // ---- Reading ----

    /** The own recipes and drafts, newest change first. */
    const mine = computed<MineEntry[]>(() => {
      const ids = new Set([...Object.keys(recipes.value), ...Object.keys(drafts.value)])
      return [...ids]
        .map((id) => ({ id, recipe: recipes.value[id] ?? null, draft: drafts.value[id] ?? null }))
        .sort((a, b) => changedAt(b) - changedAt(a) || (a.id < b.id ? 1 : -1))
    })

    /** The own recipe with this ID as stored on the server, or null. */
    function get(id: string): Recipe | null {
      return recipes.value[id] ?? null
    }

    /**
     * The copy of someone else's saved recipe on this device, or null (#652).
     * It has no `copiedFrom`. Never an own recipe, those are in get().
     */
    function savedRecipe(id: string): Recipe | null {
      return savedCopies.get(id)
    }

    /**
     * Someone else's recipe as this tab can show it without a connection, or
     * null: the copy of a saved one, or one of those opened last (#453).
     */
    function heldRecipe(id: string): Recipe | null {
      return savedCopies.get(id) ?? openedRecipes.get(id)
    }

    /** The draft of this recipe on this device, or null. */
    function draft(id: string): RecipeDraft | null {
      return drafts.value[id] ?? null
    }

    /**
     * Whether this tab learned that the own recipe `id` was deleted
     * elsewhere, on another device or in another tab (#409): by sync(),
     * fetch() or a save that found it gone. Not for a recipe deleted here
     * (remove) nor for the old ID after keepAsNew. Forgotten as soon as the
     * server delivers the recipe again (a false alarm, e.g. a sync that read
     * the collection before another tab created it). Reactive.
     */
    function wasDeletedElsewhere(id: string): boolean {
      return goneElsewhere.value.has(id)
    }

    // ---- Where items come from ----

    // The names of the recipes of others the user can read. The own entries
    // of the collection go stale, `recipes` has those.
    const foreignTitles = computed<RecipeTitle[]>(
      () =>
        storedTitles.value ??
        collection.value
          .filter((s) => !s.relations.includes('mine'))
          .map(({ id, title }) => ({ id, title })),
    )
    const foreignTitleById = computed(
      () => new Map(foreignTitles.value.map(({ id, title }) => [id, title])),
    )

    /**
     * The recipe an item comes from (`recipeId` of the item), with its name
     * if the user can read it. null for an item without one and for an own
     * recipe known to be deleted: the server forgets it, but tells nobody,
     * so the item here names it until its list loads again. `pending` while
     * a missing name may still come: after a start, until the device was read
     * and, if it had no names, the first sync is over or the connection is
     * down. Reactive.
     */
    function originOf(recipeId: string | null | undefined): RecipeOrigin | null {
      if (!recipeId) return null
      const own = recipes.value[recipeId]
      if (own) return { recipeId, title: own.title }
      if (deletedHere.value.has(recipeId) || goneElsewhere.value.has(recipeId)) return null
      const title = foreignTitleById.value.get(recipeId)
      if (title !== undefined) return { recipeId, title }
      const pending = !localRead.value || awaitingTitles.value
      return pending ? { recipeId, title: null, pending } : { recipeId, title: null }
    }

    /**
     * Asks the server once for the names of recipes nobody here knows, e.g.
     * when someone put a recipe on a list right after writing it: recipes
     * have no live events (ADR 0016). One sync for all of them, and only one
     * ever per recipe: one that stays unknown is not for this user to read.
     * `wanted` says when an item of each recipe was added (`createdAt`): if
     * that was before the last sync, its answer would have the name. A device
     * whose clock is far ahead may so miss a new name until the next sync.
     * Before the first sync it does nothing, that one is about to come.
     */
    async function findTitles(wanted: ReadonlyMap<string, string>) {
      const started = generation
      const isNew = (addedAt: string) => Date.parse(addedAt) > titlesAskedTime - TITLE_CLOCK_SKEW_MS
      const unknown = () =>
        [...wanted]
          .filter(([id, addedAt]) => !askedTitles.has(id) && isNew(addedAt))
          .map(([id]) => id)
          .filter((id) => originOf(id)?.title === null)
      if (collectionStatus.value === 'idle' || unknown().length === 0) return
      // A running one may name them already.
      if (syncing) await syncing
      if (started !== generation) return
      const missing = unknown()
      if (missing.length === 0) return
      for (const id of missing) askedTitles.add(id)
      syncAfterChange()
    }

    /**
     * Brings the own recipes up to date: asks for the collection and loads
     * the own recipes that are missing or changed (serverSeq), in batches of
     * MAX_RECIPES_PER_GET. An image that is new since (imageSeq) comes from
     * the collection itself. Own recipes the collection no longer names are
     * removed here, unless they were saved while it ran; a recipe removed
     * here while it ran does not come back. A draft of a recipe that changed
     * or was removed goes with the old version if it loses nothing and no
     * editor shows it (replaceOwnRecipe); any other draft stays.
     * Keeps the summaries of the answer as `collection`, in memory only. The
     * saved recipes among them are then brought up to date on the device
     * (savedRecipes.ts); this does not wait for it, and a failure there
     * changes no status, the own recipes are up to date all the same.
     * Never throws: a failure sets `status` and `collectionStatus` 'error'
     * and `errorCode`; the stored state and the last collection stay. A sync
     * while one runs joins it.
     */
    function sync(): Promise<void> {
      if (syncing) return syncing
      // Cleared only if it is still this one: after a user change, a late
      // end of the previous sync must not clear the sync of the next user.
      const promise = runSync().finally(() => {
        if (syncing === promise) syncing = null
      })
      syncing = promise
      return promise
    }

    async function runSync() {
      const started = generation
      const startedAt = ++clock
      const asked: Asked = { at: startedAt, time: Date.now(), userId: currentUserId() }
      const withImages = images.ids()
      const restored = loadLocal()
      if (status.value !== 'ready') status.value = 'loading'
      if (collectionStatus.value !== 'ready') collectionStatus.value = 'loading'
      errorCode.value = null
      try {
        const summaries = await service.collection()
        // The stored state first, so what the server no longer names is
        // removed from it as well.
        await restored
        if (started !== generation) return
        const own = new Set(summaries.filter((s) => s.relations.includes('mine')).map((s) => s.id))
        // At once: what the user may no longer have goes even if loading the
        // own recipes fails below.
        savedCopies.adopt(summaries, asked)
        openedRecipes.adopt(summaries, asked.at)
        const outdated = summaries.filter((s) => {
          const held = recipes.value[s.id]
          return own.has(s.id) && (!held || held.serverSeq < s.serverSeq)
        })
        const requested = outdated.map((s) => s.id)
        const batches: string[][] = []
        for (let i = 0; i < requested.length; i += MAX_RECIPES_PER_GET) {
          batches.push(requested.slice(i, i + MAX_RECIPES_PER_GET))
        }
        const loaded = (await Promise.all(batches.map((ids) => service.getMany(ids)))).flat()
        if (started !== generation) return
        // Read last: another tab may have changed a draft since loadLocal().
        const readDrafts = await readStoredDrafts()
        const storedDrafts = new Map((readDrafts ?? []).map((d) => [d.id, d]))
        const storedDraft = (id: string) => readDrafts && storedDrafts.get(id)
        // And the recipes after the drafts: a tab that saves a new recipe
        // stores it before its draft goes, so one of both is found. Only
        // needed for the images below.
        const userId = currentUserId()
        const readRecipes =
          userId && withImages.length > 0 ? await storage.readRecipes(userId) : null
        const storedRecipes = new Set(readRecipes?.map((r) => r.id))
        if (started !== generation) return

        for (const recipe of loaded) {
          // Not brought back if it was removed here while the sync ran.
          const removedMeanwhile =
            (changedAtClock.get(recipe.id) ?? 0) > startedAt && !recipes.value[recipe.id]
          if (!removedMeanwhile) replaceOwnRecipe(recipe.id, recipe, storedDraft(recipe.id))
        }
        // Requested but not answered: deleted since the collection was read.
        const answered = new Set(loaded.map((r) => r.id))
        for (const id of requested) if (!answered.has(id)) own.delete(id)
        for (const id of Object.keys(recipes.value)) {
          if (own.has(id) || (changedAtClock.get(id) ?? 0) >= startedAt) continue
          replaceOwnRecipe(id, null, storedDraft(id))
        }
        for (const s of summaries) if (own.has(s.id)) adoptImage(s.id, s)
        // Images of recipes that are gone, e.g. deleted in another tab. Only
        // those known before the collection was asked for: it cannot name a
        // recipe another tab has saved since. And only if drafts and recipes
        // could be read: the image may belong to one of them. A stored recipe
        // this tab removed itself (touchedRecipes) does not count.
        for (const id of readDrafts && readRecipes ? withImages : []) {
          if (own.has(id) || recipes.value[id] || drafts.value[id] || storedDrafts.has(id)) continue
          if (storedRecipes.has(id) && !touchedRecipes.has(id)) continue
          images.dropRecipe(id, false)
          images.dropDraft(id)
        }
        // The draft of a saved recipe this device no longer holds (gone
        // before this sync, e.g. before a reload) is a deleted one too. One
        // saved while the sync ran is held here, so it is left out.
        for (const draft of Object.values(drafts.value)) {
          if (draft.baseSeq === null || own.has(draft.id) || recipes.value[draft.id]) continue
          goneElsewhere.value.add(draft.id)
        }
        // A bookmark changed while the sync ran may be missing in its answer.
        let current = summaries
        for (const [id, bookmark] of bookmarks) {
          if (bookmark.clock > startedAt) current = withBookmark(current, id, bookmark)
          else bookmarks.delete(id)
        }
        collection.value = current
        storedTitles.value = null
        titlesAskedAt = startedAt
        titlesAskedTime = asked.time
        awaitingTitles.value = false
        persistTitles()
        status.value = 'ready'
        collectionStatus.value = 'ready'
        syncedAt = Date.now()
        void savedCopies.load()
      } catch (err) {
        await restored
        if (started !== generation) return
        status.value = 'error'
        collectionStatus.value = 'error'
        errorCode.value = apiErrorCode(err)
        awaitingTitles.value = false
      }
    }

    /**
     * Syncs only if the last successful sync is older than
     * COLLECTION_MAX_AGE_MS (or there was none), e.g. when the recipes area
     * opens (ADR 0016). After a failed sync it always syncs: the minute only
     * saves duplicate requests. Joins a sync that runs already.
     */
    function syncIfStale(): Promise<void> {
      const fresh = syncedAt !== null && Date.now() - syncedAt <= COLLECTION_MAX_AGE_MS
      if (fresh && !syncing && collectionStatus.value !== 'error') return Promise.resolve()
      return sync()
    }

    // After something changed what the collection holds: a household event or
    // a bookmark. A running sync may have asked before the change, so one
    // more follows it, shared by every change until then (like coalesce in
    // storeHelpers). Only after a first sync: before it the server may not
    // serve recipes at all (features.recipes).
    function syncAfterChange() {
      if (collectionStatus.value === 'idle') return
      if (!syncing) {
        void sync()
        return
      }
      const started = generation
      // Also after a rejection, so the queue never stays blocked.
      const after = () => {
        if (started !== generation) return
        resyncing = null
        return sync()
      }
      resyncing ??= syncing.then(after, after)
    }

    unsubscribeOnDispose([
      events.on('groupChanged', syncAfterChange),
      events.on('groupRemoved', () => {
        // The recipes of that household are not for this device any more. The
        // sync brings back the names and the copies of the others; if it
        // fails, none stay.
        householdLeftAt = ++clock
        persistTitles()
        savedCopies.clear()
        openedRecipes.clear(householdLeftAt)
        syncAfterChange()
      }),
    ])

    // Without a connection no sync comes, so nothing waits for its names.
    const stopWatching = events.onStatusChange?.((next) => {
      if (next === 'offline') awaitingTitles.value = false
    })
    if (stopWatching) unsubscribeOnDispose([stopWatching])

    /**
     * Loads one recipe fresh, e.g. when it is opened. An own recipe is kept
     * (and stored), its draft judged by the rule of sync(); someone else's is
     * returned, stays in memory (heldRecipe) and renews its copy if it is
     * saved. null if it is gone or not
     * readable: the copy here is removed then, of an own one with its draft
     * by the same rule. Throws an ApiError on
     * any other failure, e.g. offline. Waits for a change of its bookmark
     * that is running (setSaved), so the answer has it.
     */
    async function fetch(id: string): Promise<Recipe | null> {
      const started = generation
      const restored = loadLocal()
      openedRecipes.touch(id)
      if (bookmarking.has(id)) await bookmarking.get(id)
      const asked: Asked = { at: ++clock, time: Date.now(), userId: currentUserId() }
      try {
        const recipe = await service.get(id)
        // The stored state first, as in sync(): judged without it, a draft
        // would lose its base and stay (a cold start on the read page).
        await restored
        if (started !== generation) return recipe
        if (recipe.author.id !== currentUserId()) {
          openedRecipes.add(recipe, asked.at)
          void savedCopies.opened(recipe, asked).then((settled) => {
            if (!settled && started === generation) syncAfterChange()
          })
          return recipe
        }
        // Only with a draft here: then it is judged as stored on the device.
        const stored = drafts.value[id] ? await readStoredDraft(id) : undefined
        if (started === generation) replaceOwnRecipe(id, recipe, stored)
        return recipe
      } catch (err) {
        if (!isNotFound(err)) throw err
        await restored
        if (started !== generation) return null
        if (!recipes.value[id]) {
          // Someone else's, private or deleted by now: its name goes too.
          if (foreignTitleById.value.has(id) || savedCopies.get(id)) syncAfterChange()
          savedCopies.gone(id, asked)
          openedRecipes.remove(id)
          return null
        }
        const stored = await readStoredDraft(id)
        if (started === generation && recipes.value[id]) replaceOwnRecipe(id, null, stored)
        return null
      }
    }

    // ---- Bookmarks ----

    /**
     * Bookmarks someone else's recipe ("Merken") or takes the bookmark away.
     * Not the saving of a draft (saveDraft). `recipe` is the version the user
     * sees: it is on this device at once, to be read offline. Online only,
     * nothing is sent later on its own (ADR 0016): throws an ApiError if it
     * fails. The collection has the change at once and syncs again after it.
     * Requests for the same recipe run one after the other, so the last call
     * wins. Resolves to false, without an error, if the user changed
     * meanwhile.
     */
    async function setSaved(recipe: Recipe, saved: boolean): Promise<boolean> {
      const { id } = recipe
      const started = generation
      const asked: Asked = { at: 0, time: 0, userId: currentUserId() }
      const previous = bookmarking.get(id)
      const request = (async () => {
        await previous
        if (started !== generation) return
        asked.at = ++clock
        asked.time = Date.now()
        await (saved ? service.save(id) : service.unsave(id))
      })()
      const done = request.catch(() => {})
      bookmarking.set(id, done)
      try {
        await request
      } catch (err) {
        if (started !== generation) return false
        // Gone or no longer readable: the collection still names it.
        if (isNotFound(err)) {
          savedCopies.gone(id, asked)
          openedRecipes.remove(id)
          syncAfterChange()
        }
        // It may have arrived although the answer did not: ask again when
        // the recipes area opens next. A running sync may have asked before
        // it arrived and would count as fresh, so one more follows it.
        if (isOffline(err)) {
          syncedAt = null
          if (syncing) syncAfterChange()
        }
        throw err
      } finally {
        if (bookmarking.get(id) === done) bookmarking.delete(id)
      }
      if (started !== generation) return false
      const bookmark = { saved, savedAt: new Date().toISOString(), clock: ++clock }
      bookmarks.set(id, bookmark)
      collection.value = withBookmark(collection.value, id, bookmark)
      if (saved) savedCopies.add(recipe, bookmark.savedAt, asked)
      else savedCopies.drop(id)
      openedRecipes.bookmark(id, saved, bookmark.clock)
      syncAfterChange()
      return true
    }

    // ---- Drafts ----

    /**
     * Marks the draft of `id` as shown by an editor, until the returned
     * function is called (when the editor goes away). sync() then leaves it
     * even if it changes nothing: the editor may hold a change not stored
     * yet (a keystroke on the way, a correction in the ingredient field),
     * and updateDraft() would not bring a thrown away draft back.
     */
    function holdDraft(id: string): () => void {
      heldOpen.set(id, (heldOpen.get(id) ?? 0) + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        const count = (heldOpen.get(id) ?? 1) - 1
        if (count > 0) {
          heldOpen.set(id, count)
          return
        }
        heldOpen.delete(id)
        if (newerOnDevice.delete(id)) void mergeStoredDrafts()
      }
    }

    /** Starts a new recipe: a draft with a new ID (UUIDv7) and empty content. */
    function startNew(): RecipeDraft {
      const now = new Date().toISOString()
      const created: RecipeDraft = {
        id: uuidv7(),
        baseSeq: null,
        content: emptyRecipeContent(),
        editor: null,
        createdAt: now,
        updatedAt: now,
      }
      // Stored with its first change: an untouched new draft is not kept.
      setDraft(created, false)
      return created
    }

    /**
     * Starts a copy of someone else's recipe ("Kopieren und anpassen"): the
     * draft of a new recipe with the content of `original`, visible only to
     * the user. Works offline and sends nothing: like any new recipe it is
     * created when the user saves it. Each call starts another copy. The
     * image comes along: the server copies it when the recipe is created.
     */
    function startCopy(original: Recipe): RecipeDraft {
      const now = new Date().toISOString()
      const image = copyOf(original.image)
      const copy: RecipeDraft = {
        id: uuidv7(),
        baseSeq: null,
        copiedFromId: original.id,
        copiedImage: image
          ? {
              original: { recipeId: original.id, imageId: image.id },
              image: { ...image, id: uuidv7() },
            }
          : undefined,
        content: { ...contentOf(original), visibility: 'private' },
        editor: null,
        createdAt: now,
        updatedAt: now,
      }
      // Stored at once: unlike an empty new draft it holds something.
      setDraft(copy, true)
      return copy
    }

    /**
     * Starts editing a recipe: its draft if there is one (read again from
     * the device, so the newest tab wins), otherwise a new draft from the
     * stored recipe with baseSeq = serverSeq. null if neither is known here.
     */
    async function startEdit(id: string): Promise<RecipeDraft | null> {
      const started = generation
      await loadLocal()
      const stored = await readStoredDraft(id)
      if (started !== generation) return null
      const held = drafts.value[id]
      if (stored && (!held || Date.parse(stored.updatedAt) > Date.parse(held.updatedAt))) {
        setDraft(stored, false)
        return drafts.value[id]!
      }
      if (held) return held
      const recipe = recipes.value[id]
      if (!recipe) return null
      // Stored with its first change, like a new draft.
      setDraft(draftFrom(recipe), false)
      return drafts.value[id]!
    }

    /**
     * Changes a draft and stores it on this device. `editor` is free state
     * of the editor; left out, the previous one stays. Does nothing for an
     * unknown draft: after a reset or discardDraft a late call of the editor
     * must not bring it back.
     */
    function updateDraft(id: string, content: RecipeContent, editor?: unknown) {
      const held = drafts.value[id]
      if (!held) return
      setDraft(
        {
          ...toRaw(held),
          content: copyOf(content),
          editor: editor === undefined ? held.editor : copyOf(editor),
          updatedAt: new Date().toISOString(),
        },
        true,
      )
    }

    /** Throws the draft away, here and on this device. */
    function discardDraft(id: string) {
      if (!drafts.value[id]) return
      dropDraft(id)
    }

    /**
     * Throws the draft away, here and on this device, unless the device
     * stores a newer one of it (written by another tab) that changes
     * something (`changes`, e.g. RecipeDraftControl.storedChanges): that
     * one stays, and with it the draft here. For an editor that goes away
     * while its own draft changes nothing.
     * Reads the device first, so it also keeps the draft if it changed
     * here meanwhile or the user changed. Resolves to whether it is gone.
     */
    async function discardDraftUnlessNewerStored(
      id: string,
      changes: (stored: RecipeDraft) => boolean,
    ): Promise<boolean> {
      const started = generation
      const revision = draftRevisions.get(id)
      const image = images.draftChange(id)
      const stored = await readStoredDraft(id)
      const here = drafts.value[id]
      if (started !== generation || !here || draftRevisions.get(id) !== revision) return false
      // Another tab chose another image for this draft since.
      if (here.imageChange && here.imageChange !== image) return false
      if (stored && Date.parse(stored.updatedAt) > Date.parse(here.updatedAt) && changes(stored)) {
        return false
      }
      dropDraft(id)
      return true
    }

    /**
     * For an editor whose draft changes nothing, or only the image, when the
     * store has a newer version: the draft goes, or with a change of the
     * image goes on from that version, with its text. `stays` is asked right
     * before, so a word typed while the device was read still counts; it gets
     * the draft another tab stored on the device, if that is newer. Resolves
     * to the draft to go on with, null if the one here stays.
     */
    async function followNewest(
      id: string,
      stays: (newer: RecipeDraft | null) => boolean,
    ): Promise<RecipeDraft | null> {
      const started = generation
      const revision = draftRevisions.get(id)
      const stored = await readStoredDraft(id)
      const here = drafts.value[id]
      const newest = recipes.value[id]
      if (started !== generation || !here || !newest) return null
      if (draftRevisions.get(id) !== revision) return null
      const newer = stored && Date.parse(stored.updatedAt) > Date.parse(here.updatedAt)
      if (stays(newer ? stored : null)) return null
      if (here.imageChange) {
        // Newer than the one on the device, or startEdit() would take that.
        const updatedAt = new Date().toISOString()
        setDraft({ ...onVersion(toRaw(here), newest), updatedAt }, true)
      } else {
        dropDraft(id)
        // Stored with its first change, like a new draft.
        setDraft(draftFrom(newest), false)
      }
      return drafts.value[id]!
    }

    /**
     * After `gone`: turns the draft into the draft of a new recipe, with a
     * new ID and no baseSeq, stored on this device. Saving it is then an
     * ordinary create that can be repeated, also after a reload. A new photo
     * comes along, the image of the deleted recipe is gone. (A copy never
     * saved still has the one of the original.) The editor goes on with the
     * returned draft (its new ID). null for an unknown draft.
     */
    function keepAsNew(id: string): RecipeDraft | null {
      const held = drafts.value[id]
      if (!held) return null
      const newId = uuidv7()
      const taken = held.baseSeq === null ? copyOf(held.copiedImage) : undefined
      images.moveDraft(id, newId, taken?.image)
      const renamed: RecipeDraft = {
        ...toRaw(held),
        id: newId,
        copiedImage: taken,
        baseSeq: null,
        updatedAt: new Date().toISOString(),
      }
      dropDraft(id)
      goneElsewhere.value.delete(id)
      deletedHere.value.add(id)
      setDraft(renamed, true)
      return drafts.value[newId]!
    }

    /**
     * Saves a draft. A new recipe is created with the draft's ID, a changed
     * one replaced with its baseSeq. Only one save per draft runs; a second
     * call while it runs gets the same result. See SaveResult for the
     * outcomes; it never throws for a failed request. An image that waits is
     * sent after it. A draft that only changes the image leaves the text as
     * the server has it, also if it was changed elsewhere.
     */
    function saveDraft(id: string, options: SaveOptions = {}): Promise<SaveResult> {
      const running = saving.get(id)
      if (running) return running
      const held = drafts.value[id]
      if (!held) return Promise.resolve({ kind: 'noDraft' })
      const promise = save(toRaw(held), options).finally(() => {
        if (saving.get(id) === promise) saving.delete(id)
      })
      saving.set(id, promise)
      return promise
    }

    async function save(sent: RecipeDraft, options: SaveOptions): Promise<SaveResult> {
      const started = generation
      const revision = draftRevisions.get(sent.id)
      const content = copyOf(sent.content)
      const copied = imageToCopy(sent)
      const untouched = untouchedBase(sent, content, options.base)
      try {
        if (copied) {
          await images.noteCopy(sent.id, copied)
          // Another user by now: nothing of this may be sent.
          if (started !== generation) return { kind: 'noDraft' }
        }
        let recipe: Recipe
        if (options.overwrite !== undefined) {
          // After a conflict: replace the version the user saw, and only it.
          recipe = await service.replace(sent.id, options.overwrite, content)
        } else if (sent.baseSeq === null) {
          // An original that is gone by now is no error: the server then
          // creates the copy without the link to it.
          recipe = await service.create({
            id: sent.id,
            copiedFromId: sent.copiedFromId,
            copyImage: copied && copyRequest(copied, sent.copiedImage!),
            recipe: content,
          })
          if (!sameContent(recipe, content)) {
            // 200: the recipe exists already. Unchanged since it was created
            // (createdAt = updatedAt), it is an earlier try of this draft whose
            // answer got lost, and the draft changed since: replace it.
            // Changed since, someone else (e.g. another device) saved over it:
            // that is a conflict, not something to overwrite blindly.
            if (Date.parse(recipe.updatedAt) !== Date.parse(recipe.createdAt)) {
              return conflict(started, recipe)
            }
            recipe = await service.replace(sent.id, recipe.serverSeq, content)
          }
        } else if (untouched) {
          // Replacing the text by itself would make it a new version, and a
          // draft on another device would ask about a change that is none
          // (ADR 0018, point 6). If another device changed the text, theirs
          // is the only change: nothing to ask, the recipe has both.
          recipe = await service.get(sent.id)
          return await saved(started, sent, revision, recipe, untouched)
        } else {
          recipe = await service.replace(sent.id, sent.baseSeq, content)
        }
        const result = await saved(started, sent, revision, recipe)
        // 0: it never had one. Any other number without an image says that it
        // was removed since, by the user on another device.
        const imageMissing = copied !== undefined && !recipe.image && recipe.imageSeq === 0
        return result.kind === 'saved' && imageMissing ? { ...result, imageMissing } : result
      } catch (err) {
        if (err instanceof ApiError && err.code === RECIPE_OUTDATED) {
          return outdated(started, sent, revision, content)
        }
        return failed(started, sent.id, err)
      }
    }

    // The image the server is to copy when it creates the recipe: the one of
    // the original with the crop chosen here. undefined if the draft is no
    // such copy, or if the user removed the image or chose another one.
    function imageToCopy(draft: RecipeDraft): RecipeImage | undefined {
      const taken = draft.baseSeq === null ? draft.copiedImage : undefined
      if (!taken) return undefined
      const wanted = images.wantedByDraft(draft.id)
      const image = wanted === undefined ? taken.image : wanted
      return image?.id === taken.image.id ? copyOf(image) : undefined
    }

    function copyRequest(
      { id, focusX, focusY, zoom }: RecipeImage,
      { original }: CopiedImage,
    ): CreateRecipeRequest['copyImage'] {
      return { id, originalId: original.imageId, focusX, focusY, zoom }
    }

    // The version a draft is based on, if the draft changes the image and
    // not a word of that version; otherwise null. Also in doubt: if neither
    // this store nor the caller (`known`) has that version any more.
    function untouchedBase(
      draft: RecipeDraft,
      content: RecipeContent,
      known: Recipe | null | undefined,
    ): Recipe | null {
      if (!draft.imageChange) return null
      const base = [recipes.value[draft.id], known].find((r) => r?.serverSeq === draft.baseSeq)
      return base && unchangedFrom(base, content) ? toRaw(base) : null
    }

    // RECIPE_OUTDATED: loads the newest version. If it says what the draft
    // says (e.g. the answer of an earlier try got lost), it counts as saved;
    // otherwise it is a conflict.
    async function outdated(
      started: number,
      sent: RecipeDraft,
      revision: number | undefined,
      content: RecipeContent,
    ): Promise<SaveResult> {
      let current: Recipe
      try {
        current = await service.get(sent.id)
      } catch (err) {
        return failed(started, sent.id, err)
      }
      if (sameContent(current, content)) return saved(started, sent, revision, current)
      return conflict(started, current)
    }

    // The draft stays; the newest version replaces the local copy.
    function conflict(started: number, current: Recipe): SaveResult {
      if (started === generation) setRecipe(current)
      return { kind: 'conflict', current }
    }

    function failed(started: number, id: string, err: unknown): SaveResult {
      if (isOffline(err)) return { kind: 'offline' }
      if (isNotFound(err)) {
        if (started === generation) {
          if (recipes.value[id]) dropRecipe(id)
          goneElsewhere.value.add(id)
        }
        return { kind: 'gone' }
      }
      return { kind: 'rejected', code: apiErrorCode(err) }
    }

    // Holds the saved recipe. The draft goes, unless it changed while the
    // save was on the way, here or in another tab (stored on the device
    // after `sent`): then the newer one stays, now based on the saved version.
    // `untouched` is the base of a draft whose text was not sent, as it only
    // changed the image (untouchedBase).
    async function saved(
      started: number,
      sent: RecipeDraft,
      revision: number | undefined,
      recipe: Recipe,
      untouched: Recipe | null = null,
    ): Promise<SaveResult> {
      const result: SaveResult & { kind: 'saved' } = { kind: 'saved', recipe }
      if (started === generation) {
        setRecipe(recipe)
        // A sync may have brought an even newer text since it was asked for.
        if (untouched) recipe = toRaw(recipes.value[recipe.id]) ?? recipe
        result.recipe = recipe
        const replaced = untouched && !sameContent(recipe, contentOf(untouched)) ? untouched : null
        if (replaced) result.textFromElsewhere = true
        if (sent.baseSeq === null && sent.copiedImage) {
          images.copyCreated(sent.id, sent.imageChange, sent.copiedImage.image.id, recipe)
        }
        // Before the draft goes: its image waits from now on.
        if (sent.imageChange) images.promote(sent.id, sent.imageChange)
        await finishDraft(started, sent, revision, recipe, replaced)
      }
      // One refused before is not sent again.
      if (started !== generation || !images.canSend(sent.id)) return result
      return { ...result, image: images.send(sent.id) }
    }

    // `replaced`: the version the draft is based on, if `recipe` has a text
    // from elsewhere instead of its text.
    async function finishDraft(
      started: number,
      sent: RecipeDraft,
      revision: number | undefined,
      recipe: Recipe,
      replaced: Recipe | null,
    ) {
      // A draft that stays: on the saved version. If that has a text from
      // elsewhere, the draft takes it over as well, unless it changes a word
      // by now: then it keeps its base, and saving it asks. An editor that
      // shows the draft still has the old text: on the new base, that would
      // replace the text from elsewhere without a question.
      const goOn = (draft: RecipeDraft) => {
        if (!replaced) {
          setDraft({ ...draft, baseSeq: recipe.serverSeq }, true)
          return
        }
        const follows =
          !heldOpen.has(sent.id) &&
          draft.baseSeq === replaced.serverSeq &&
          !draftChangesText(draft, replaced)
        setDraft(follows ? onVersion(draft, recipe) : draft, true)
      }
      if (draftRevisions.get(sent.id) === revision) {
        const stored = await readStoredDraft(sent.id)
        if (started !== generation) return
        if (draftRevisions.get(sent.id) === revision) {
          if (stored && Date.parse(stored.updatedAt) > Date.parse(sent.updatedAt)) goOn(stored)
          // Another tab chose an image for this draft that was not shown
          // here, so it was not saved with it.
          else if (images.draftChange(sent.id)) goOn(sent)
          else if (drafts.value[sent.id]) dropDraft(sent.id)
          return
        }
      }
      // Changed here meanwhile (unless it was thrown away).
      const held = drafts.value[sent.id]
      if (held) goOn(toRaw(held))
    }

    /**
     * Deletes an own recipe on the server, then here; a draft of it goes
     * too. Waits for a save of it that is running. A draft that was never
     * saved is only thrown away here, without the network. Otherwise online
     * only: throws an ApiError if it fails. A recipe that is gone already
     * counts as deleted.
     */
    async function remove(id: string) {
      const started = generation
      // Otherwise a create still on the way would bring the recipe back.
      await saving.get(id)
      if (started !== generation) return
      if (!recipes.value[id] && drafts.value[id]?.baseSeq === null) {
        dropDraft(id)
        return
      }
      try {
        await service.remove(id)
      } catch (err) {
        if (!isNotFound(err)) throw err
      }
      if (started !== generation) return
      dropRecipe(id)
      deletedHere.value.add(id)
      goneElsewhere.value.delete(id)
      if (drafts.value[id]) dropDraft(id)
    }

    // ---- Images ----

    // An image is only changed in the editor: false without a draft.
    function inDraft(id: string, change: () => void): boolean {
      if (!drafts.value[id]) return false
      changeDraftImage(id, change)
      return true
    }

    /**
     * Takes a photo (shrinkPhoto) as the new image of the draft of `id`,
     * shown as a whole or with `crop`. Saving the draft sends it. false, also
     * for the next two, if there is no such draft. Whether the device could
     * store it, draftImage() tells a moment later (`onlyInThisTab`).
     */
    function chooseImage(id: string, photo: ShrunkPhoto, crop?: ImageCrop): boolean {
      return inDraft(id, () => images.choose(id, photo, crop))
    }

    /** Changes which part of the image is shown, in the draft of `id`. */
    function cropImage(id: string, crop: ImageCrop): boolean {
      return inDraft(id, () => images.crop(id, crop))
    }

    /** Removes the image, in the draft of `id`. */
    function removeImage(id: string): boolean {
      return inDraft(id, () => images.remove(id))
    }

    /**
     * Removes the image like removeImage() and returns the way back
     * ("Rückgängig"), null without a draft. The way back does nothing once
     * the draft is saved, thrown away or has another image.
     */
    function removeImageWithUndo(id: string): (() => boolean) | null {
      const undo = images.undoOfRemoval(id)
      return removeImage(id) ? () => inDraft(id, undo) : null
    }

    /** The image as the editor shows it: with the change of the draft. */
    function draftImage(id: string): DraftImage {
      return images.shownInDraft(id)
    }

    /**
     * The image of an own recipe as this device shows it elsewhere: with the
     * change that waits. Nobody else's recipe is held here, so for one it
     * says "no image": take the recipe's own (`recipe.image`).
     */
    function shownImage(id: string): ShownImage {
      return images.shown(id)
    }

    /**
     * Calls `listener` whenever sending the image of a recipe ended, after
     * saving it or with sendImage() or takeMyImage(), so that the outcome is
     * told also where the caller is gone (useRecipeImageResults). Returns the
     * function that stops it.
     */
    function onImageResult(listener: (id: string, result: ImageResult) => void): () => void {
      imageListeners.add(listener)
      return () => imageListeners.delete(listener)
    }

    return {
      recipes,
      drafts,
      status,
      errorCode,
      collection,
      collectionStatus,
      mine,
      get,
      savedRecipe,
      heldRecipe,
      /**
       * The saved recipes this tab can show without a connection, last saved
       * first. Some may only be in its memory and gone after a reload: when
       * the device is full, its database blocked, or there is none.
       */
      savedOnDevice: savedCopies.copies,
      draft,
      wasDeletedElsewhere,
      originOf,
      findTitles,
      loadLocal,
      sync,
      syncIfStale,
      fetch,
      setSaved,
      startNew,
      startCopy,
      startEdit,
      holdDraft,
      updateDraft,
      discardDraft,
      discardDraftUnlessNewerStored,
      followNewest,
      keepAsNew,
      saveDraft,
      remove,
      chooseImage,
      cropImage,
      removeImage,
      removeImageWithUndo,
      draftImage,
      shownImage,
      imageStatus: images.status,
      /** Image changes the device could not store; signing out counts them (readUnsentData). */
      imagesOnlyInThisTab: (): ImageEntry[] => images.onlyInThisTab(),
      sendImage: images.send,
      cancelImage: images.cancel,
      discardImage: images.discard,
      takeMyImage: images.takeMine,
      takeOtherImage: images.takeOther,
      onImageResult,
      reset,
    }
  })
}

export const useRecipesStore = defineRecipesStore(
  recipesService,
  () => useAuthStore().user?.id ?? null,
)
