import { computed, ref, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'

import { ApiError, apiErrorCode, ERROR_CODE_NETWORK } from '@/services/api/client'
import { MAX_RECIPES_PER_GET, recipesService, type RecipesService } from '@/services/api/recipes'
import {
  contentOf,
  emptyRecipeContent,
  sameContent,
  type RecipeDraft,
} from '@/services/recipeContent'
import { localData, type LocalData } from '@/services/storage/localData'
import { createPersistQueue } from '@/services/storage/persistQueue'
import { uuidv7 } from '@/services/sync/uuidv7'
import { useAuthStore } from '@/stores/auth'
import { newerByServerSeq, type LoadStatus } from '@/stores/storeHelpers'
import type { ApiErrorCode, Recipe, RecipeContent } from '@/types/api'

export type { RecipeDraft } from '@/services/recipeContent'

/**
 * How saving a draft went. `kind` tells the cases apart, so after
 * `if (r.kind === 'conflict')` TypeScript knows that `r.current` is there.
 * In every case but `saved` the draft stays.
 */
export type SaveResult =
  /** Stored on the server; the draft is gone (unless it changed meanwhile). */
  | { kind: 'saved'; recipe: Recipe }
  /** No network or a timeout: nothing is sent later on its own. */
  | { kind: 'offline' }
  /** Saved elsewhere since the draft started; `current` is the newest version. */
  | { kind: 'conflict'; current: Recipe }
  /** Deleted elsewhere; saveDraft(id, { asNew: true }) keeps it as a new recipe. */
  | { kind: 'gone' }
  /** Refused by the server, e.g. a validation error or TOO_MANY_RECIPES. */
  | { kind: 'rejected'; code: string }

export interface SaveOptions {
  /** After a conflict: replace the newest version (`current`) with the draft. */
  overwrite?: boolean
  /** After `gone`: create the draft as a new recipe with a new ID. */
  asNew?: boolean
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
  'readRecipes' | 'writeRecipes' | 'readRecipeDrafts' | 'writeRecipeDraft' | 'removeRecipeDraft'
>

const RECIPE_OUTDATED: ApiErrorCode = 'RECIPE_OUTDATED'
const RECIPE_NOT_FOUND: ApiErrorCode = 'RECIPE_NOT_FOUND'
// The persistQueue key of the own recipes; drafts have one key each.
const RECIPES_KEY = 'recipes'
const draftKey = (id: string) => `draft:${id}`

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
 * The stored state is read once per user, by the first sync(), fetch() or
 * startEdit(). It only fills in what the store does not hold yet and never
 * sets `ready`. On a user change (`currentUserId`) reset() drops everything,
 * writes not done yet and late answers.
 */
export function defineRecipesStore(
  service: RecipesService,
  currentUserId: () => string | null,
  storage: RecipesLocal = localData,
) {
  return defineStore('recipes', () => {
    const recipes = ref<Record<string, Recipe>>({})
    const drafts = ref<Record<string, RecipeDraft>>({})
    const status = ref<LoadStatus>('idle')
    const errorCode = ref<string | null>(null)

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
    // Counts changes per draft, so a save can tell whether the draft changed
    // while it was on the way.
    const draftRevisions = new Map<string, number>()
    // One running save per draft ID; a second tap gets the same promise.
    const saving = new Map<string, Promise<SaveResult>>()
    // The new ID of a draft saved with asNew, kept while it is not saved,
    // so trying again sends the same ID and cannot create a second recipe.
    const asNewIds = new Map<string, string>()
    let restoring: Promise<void> | null = null
    let syncing: Promise<void> | null = null

    const persistQueue = createPersistQueue()
    // Recipes whose stored copy has to be written or removed.
    const dirtyRecipes = new Set<string>()

    function reset() {
      generation++
      recipes.value = {}
      drafts.value = {}
      status.value = 'idle'
      errorCode.value = null
      changedAtClock.clear()
      touchedRecipes.clear()
      touchedDrafts.clear()
      draftRevisions.clear()
      saving.clear()
      asNewIds.clear()
      restoring = null
      syncing = null
      dirtyRecipes.clear()
      persistQueue.clear()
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
          ? storage.writeRecipeDraft(userId, toRaw(draft))
          : storage.removeRecipeDraft(userId, id)
      })
    }

    function setRecipe(recipe: Recipe) {
      recipes.value[recipe.id] = newerByServerSeq(recipes.value[recipe.id], recipe)
      touchedRecipes.add(recipe.id)
      changedAtClock.set(recipe.id, ++clock)
      persistRecipes([recipe.id])
    }

    function dropRecipe(id: string) {
      delete recipes.value[id]
      touchedRecipes.add(id)
      changedAtClock.set(id, ++clock)
      persistRecipes([id])
    }

    function setDraft(draft: RecipeDraft, persist: boolean) {
      drafts.value[draft.id] = draft
      touchedDrafts.add(draft.id)
      draftRevisions.set(draft.id, (draftRevisions.get(draft.id) ?? 0) + 1)
      if (persist) persistDraft(draft.id)
    }

    function dropDraft(id: string) {
      delete drafts.value[id]
      touchedDrafts.add(id)
      draftRevisions.set(id, (draftRevisions.get(id) ?? 0) + 1)
      asNewIds.delete(id)
      persistDraft(id)
    }

    // Reads the stored recipes and drafts once per user. They only fill in
    // what this store does not hold and did not change.
    function restore(): Promise<void> {
      restoring ??= (async () => {
        const started = generation
        const userId = currentUserId()
        if (!userId) return
        const [storedRecipes, storedDrafts] = await Promise.all([
          storage.readRecipes(userId),
          storage.readRecipeDrafts(userId),
        ])
        if (started !== generation) return
        for (const recipe of storedRecipes ?? []) {
          if (!touchedRecipes.has(recipe.id)) recipes.value[recipe.id] = recipe
        }
        for (const draft of storedDrafts ?? []) {
          if (!touchedDrafts.has(draft.id)) drafts.value[draft.id] = draft
        }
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

    /** The draft of this recipe on this device, or null. */
    function draft(id: string): RecipeDraft | null {
      return drafts.value[id] ?? null
    }

    /**
     * Brings the own recipes up to date: asks for the collection and loads
     * the own recipes that are missing or changed (serverSeq), in batches of
     * MAX_RECIPES_PER_GET. Own recipes the collection no longer names are
     * removed here, unless they were saved while it ran. Drafts stay as they
     * are. Never throws: a failure sets `status` 'error' and `errorCode`,
     * and the stored state stays. A sync while one runs joins it.
     */
    function sync(): Promise<void> {
      syncing ??= runSync().finally(() => {
        syncing = null
      })
      return syncing
    }

    async function runSync() {
      const started = generation
      const startedAt = ++clock
      const restored = restore()
      if (status.value !== 'ready') status.value = 'loading'
      errorCode.value = null
      try {
        const collection = await service.collection()
        // The stored state first, so what the server no longer names is
        // removed from it as well.
        await restored
        if (started !== generation) return
        const own = new Set(collection.filter((s) => s.relations.includes('mine')).map((s) => s.id))
        const outdated = collection.filter((s) => {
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

        for (const recipe of loaded) setRecipe(recipe)
        // Requested but not answered: deleted since the collection was read.
        const answered = new Set(loaded.map((r) => r.id))
        for (const id of requested) if (!answered.has(id)) own.delete(id)
        for (const id of Object.keys(recipes.value)) {
          if (!own.has(id) && (changedAtClock.get(id) ?? 0) < startedAt) dropRecipe(id)
        }
        status.value = 'ready'
      } catch (err) {
        await restored
        if (started !== generation) return
        status.value = 'error'
        errorCode.value = apiErrorCode(err)
      }
    }

    /**
     * Loads one recipe fresh, e.g. when it is opened. An own recipe is kept
     * (and stored); someone else's is only returned. null if it is gone or
     * not readable: an own copy here is removed then, a draft stays. Throws
     * an ApiError on any other failure, e.g. offline.
     */
    async function fetch(id: string): Promise<Recipe | null> {
      const started = generation
      void restore()
      try {
        const recipe = await service.get(id)
        if (started === generation && recipe.author.id === currentUserId()) setRecipe(recipe)
        return recipe
      } catch (err) {
        if (!isNotFound(err)) throw err
        if (started === generation && recipes.value[id]) dropRecipe(id)
        return null
      }
    }

    // ---- Drafts ----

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
     * Starts editing a recipe: its draft if there is one (read again from
     * the device, so the newest tab wins), otherwise a new draft from the
     * stored recipe with baseSeq = serverSeq. null if neither is known here.
     */
    async function startEdit(id: string): Promise<RecipeDraft | null> {
      const started = generation
      const userId = currentUserId()
      await restore()
      const stored = userId
        ? (await storage.readRecipeDrafts(userId))?.find((d) => d.id === id)
        : undefined
      if (started !== generation) return null
      const held = drafts.value[id]
      if (stored && (!held || Date.parse(stored.updatedAt) > Date.parse(held.updatedAt))) {
        setDraft(stored, false)
        return drafts.value[id]!
      }
      if (held) return held
      const recipe = recipes.value[id]
      if (!recipe) return null
      const now = new Date().toISOString()
      // Stored with its first change, like a new draft.
      setDraft(
        {
          id,
          baseSeq: recipe.serverSeq,
          content: contentOf(recipe),
          editor: null,
          createdAt: now,
          updatedAt: now,
        },
        false,
      )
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
     * Saves a draft. A new recipe is created with the draft's ID, a changed
     * one replaced with its baseSeq. Only one save per draft runs; a second
     * call while it runs gets the same result. See SaveResult for the
     * outcomes; it never throws for a failed request.
     */
    function saveDraft(id: string, options: SaveOptions = {}): Promise<SaveResult> {
      const running = saving.get(id)
      if (running) return running
      const held = drafts.value[id]
      if (!held) return Promise.reject(new Error(`no recipe draft ${id}`))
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
      let targetId = sent.id
      if (options.asNew) {
        targetId = asNewIds.get(sent.id) ?? uuidv7()
        asNewIds.set(sent.id, targetId)
      }
      const isNew = options.asNew || sent.baseSeq === null
      try {
        let recipe: Recipe
        if (isNew) {
          recipe = await service.create({ id: targetId, recipe: content })
          // 200: an earlier try arrived and only its answer got lost. If the
          // draft changed since, the stored recipe is older: replace it.
          if (!sameContent(recipe, content)) {
            recipe = await service.replace(targetId, recipe.serverSeq, content)
          }
        } else {
          // After a conflict the newest version is held here.
          const baseSeq = options.overwrite
            ? (recipes.value[targetId]?.serverSeq ?? sent.baseSeq!)
            : sent.baseSeq!
          recipe = await service.replace(targetId, baseSeq, content)
        }
        return saved(started, sent.id, revision, recipe)
      } catch (err) {
        if (err instanceof ApiError && err.code === RECIPE_OUTDATED) {
          return outdated(started, sent.id, revision, targetId, content)
        }
        return failed(started, targetId, err)
      }
    }

    // RECIPE_OUTDATED: loads the newest version. If it says what the draft
    // says (e.g. the answer of an earlier try got lost), it counts as saved;
    // otherwise it is a conflict, and the newest version is held here.
    async function outdated(
      started: number,
      draftId: string,
      revision: number | undefined,
      targetId: string,
      content: RecipeContent,
    ): Promise<SaveResult> {
      let current: Recipe
      try {
        current = await service.get(targetId)
      } catch (err) {
        return failed(started, targetId, err)
      }
      if (sameContent(current, content)) return saved(started, draftId, revision, current)
      if (started === generation) setRecipe(current)
      return { kind: 'conflict', current }
    }

    function failed(started: number, targetId: string, err: unknown): SaveResult {
      if (isOffline(err)) return { kind: 'offline' }
      if (isNotFound(err)) {
        if (started === generation && recipes.value[targetId]) dropRecipe(targetId)
        return { kind: 'gone' }
      }
      return { kind: 'rejected', code: apiErrorCode(err) }
    }

    // Holds the saved recipe. The draft goes, unless it changed while the
    // save was on the way: then it stays, now based on the saved version.
    function saved(
      started: number,
      draftId: string,
      revision: number | undefined,
      recipe: Recipe,
    ): SaveResult {
      if (started !== generation) return { kind: 'saved', recipe }
      setRecipe(recipe)
      asNewIds.delete(draftId)
      const held = drafts.value[draftId]
      if (held && draftRevisions.get(draftId) !== revision) {
        if (draftId !== recipe.id) dropDraft(draftId)
        setDraft({ ...toRaw(held), id: recipe.id, baseSeq: recipe.serverSeq }, true)
      } else if (held) {
        dropDraft(draftId)
      }
      return { kind: 'saved', recipe }
    }

    /**
     * Deletes an own recipe on the server, then here; a draft of it goes
     * too. Online only: throws an ApiError if it fails. A recipe that is
     * gone already counts as deleted.
     */
    async function remove(id: string) {
      const started = generation
      try {
        await service.remove(id)
      } catch (err) {
        if (!isNotFound(err)) throw err
      }
      if (started !== generation) return
      dropRecipe(id)
      if (drafts.value[id]) dropDraft(id)
    }

    return {
      recipes,
      drafts,
      status,
      errorCode,
      mine,
      get,
      draft,
      sync,
      fetch,
      startNew,
      startEdit,
      updateDraft,
      discardDraft,
      saveDraft,
      remove,
      reset,
    }
  })
}

export const useRecipesStore = defineRecipesStore(
  recipesService,
  () => useAuthStore().user?.id ?? null,
)
