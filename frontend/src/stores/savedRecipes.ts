import { computed, shallowRef } from 'vue'

import type { RecipesService } from '@/services/api/recipes'
import {
  asCopy,
  missingFrom,
  reconciled,
  renewed,
  type SavedCopy,
  type SavedPlace,
  type WantedCopy,
} from '@/services/savedRecipes'
import type { LocalData } from '@/services/storage/localData'
import type { Recipe, RecipeSummary } from '@/types/api'

/**
 * How many saved recipes one request loads. Fewer than the server allows
 * (MAX_RECIPES_PER_GET): 50 very long ones could take longer than a request
 * may.
 */
export const SAVED_RECIPES_PER_GET = 20

export type SavedRecipesLocal = Pick<
  LocalData,
  | 'readSavedRecipes'
  | 'syncSavedRecipes'
  | 'addSavedRecipe'
  | 'renewSavedRecipes'
  | 'removeSavedRecipes'
>

/** When the server was asked for something (clock value), and for whom. */
export interface Asked {
  at: number
  userId: string | null
}

/** What this part needs from the recipes store it belongs to. */
export interface SavedRecipesHost {
  currentUserId(): string | null
  /** Moves the clock of the store on and answers it. */
  tick(): number
}

function wantedOf(recipe: Omit<WantedCopy, 'savedAt'>, savedAt: string): WantedCopy {
  const { id, serverSeq, author, image, imageSeq } = recipe
  return { id, savedAt, serverSeq, author, image, imageSeq }
}

function byId<T extends { id: string }>(values: readonly T[]): Map<string, T> {
  return new Map(values.map((value) => [value.id, value]))
}

/**
 * The recipes of others the user saved ("Merken"), kept on this device to
 * open them offline (#652, addendum to ADR 0016). A part of the recipes store
 * (recipes.ts), which tells it what the server said.
 *
 * Only the server decides who may read a recipe. So a copy goes as soon as
 * anything says that it should: the collection no longer names it as saved
 * (update), opening it finds it gone or not saved (gone, opened), the user
 * takes the bookmark away (drop) or leaves a household (clear). A failed
 * request says nothing, so nothing goes then.
 *
 * What is on the device counts, not what this tab knows: another tab may have
 * changed it, or the database opened only later. This tab follows it. Each
 * copy has a place there (SavedPlace), and a loaded recipe is only stored
 * where the place is still there, so a late answer brings nothing back.
 */
export function createSavedRecipes(
  service: Pick<RecipesService, 'getMany'>,
  storage: SavedRecipesLocal,
  host: SavedRecipesHost,
) {
  // Replaced as a whole, never changed in place.
  const places = shallowRef<ReadonlyMap<string, SavedPlace>>(new Map())
  // Copies added or dropped here (clock value): an answer asked for before
  // that does not count for them.
  const touched = new Map<string, number>()
  // When the user last left a household (clock value, 0: never).
  let clearedAt = 0
  // Bumped by whatever replaces all places: what still runs for the ones
  // before (loading, reading the device) ends.
  let round = 0
  // The last collection taken over, to do it again when the database opens late.
  let latest: { summaries: RecipeSummary[]; asked: Asked } | null = null

  const outdated = (id: string, asked: Asked) =>
    asked.at < clearedAt || (touched.get(id) ?? 0) > asked.at

  function reset() {
    round++
    places.value = new Map()
    touched.clear()
    clearedAt = 0
    latest = null
  }

  /** Reads what the device has. It only fills in what is not known here. */
  async function restore() {
    const mine = round
    const userId = host.currentUserId()
    const stored = userId && (await storage.readSavedRecipes(userId))
    if (!stored || mine !== round) return
    const unknown = stored.filter(({ id }) => !touched.has(id))
    places.value = new Map([...byId(unknown), ...places.value])
  }

  // What the collection wants, with what changed here since it was asked for.
  function wantedNow(summaries: RecipeSummary[], asked: Asked): WantedCopy[] {
    // The server says when for every saved one. If it did not, that would be
    // no reason to lose the copy.
    const wanted = byId(
      summaries
        .filter((s) => s.saved && !s.relations.includes('mine'))
        .map((s) => wantedOf(s, s.savedAt ?? s.createdAt)),
    )
    for (const [id, at] of touched) {
      if (at <= asked.at) continue
      const place = places.value.get(id)
      if (place?.recipe) wanted.set(id, wantedOf(place.recipe, place.savedAt))
      else wanted.delete(id)
    }
    return [...wanted.values()]
  }

  /**
   * Takes over the collection the server answered: first the copies it no
   * longer names as saved go, then what is missing or changed is loaded, in
   * the background. A newer one ends the loading of the one before; what a
   * failure leaves out comes with the next one.
   */
  async function update(summaries: RecipeSummary[], asked: Asked) {
    const { userId } = asked
    if (!userId || asked.at < clearedAt) return
    latest = { summaries, asked }
    for (const [id, at] of touched) if (at <= asked.at) touched.delete(id)
    const mine = ++round
    const startedAt = host.tick()
    const wanted = wantedNow(summaries, asked)
    places.value = byId(reconciled([...places.value.values()], wanted))
    const stored = await storage.syncSavedRecipes(userId, wanted)
    if (mine !== round) return
    if (stored) followDevice(stored, wanted, startedAt)
    await load(missingFrom(stored ?? [...places.value.values()], wanted), userId, mine)
  }

  // The places as the device has them. A text that is only here stays (the
  // device could not store it), and so does what changed here since.
  function followDevice(stored: SavedPlace[], wanted: WantedCopy[], startedAt: number) {
    const serverSeqs = new Map(wanted.map(({ id, serverSeq }) => [id, serverSeq]))
    const next = byId(
      stored.map((place) => {
        const here = places.value.get(place.id)?.recipe ?? null
        const current = [here, place.recipe].find((r) => r?.serverSeq === serverSeqs.get(place.id))
        return { ...place, recipe: current ?? here ?? place.recipe }
      }),
    )
    for (const [id, at] of touched) {
      if (at <= startedAt) continue
      const place = places.value.get(id)
      if (place) next.set(id, place)
      else next.delete(id)
    }
    places.value = next
  }

  // One batch after the other, each stored at once.
  async function load(ids: string[], userId: string, mine: number) {
    try {
      for (let i = 0; i < ids.length; i += SAVED_RECIPES_PER_GET) {
        const batch = ids.slice(i, i + SAVED_RECIPES_PER_GET).filter((id) => places.value.has(id))
        if (batch.length === 0) continue
        const asked = { at: host.tick(), userId }
        const loaded = await service.getMany(batch)
        if (mine !== round) return
        const saved = loaded.filter((recipe) => recipe.saved && !outdated(recipe.id, asked))
        // Not answered or not saved: that changed since the collection.
        const kept = byId(saved)
        drop(
          batch.filter((id) => !kept.has(id) && !outdated(id, asked)),
          userId,
        )
        await renew(saved, userId)
        if (mine !== round) return
      }
    } catch (err) {
      if (mine === round) console.warn('recipes: could not load all saved recipes', err)
    }
  }

  // Stores loaded recipes where they still have a place, here and on the
  // device. Answers whether all had one.
  async function renew(loaded: Recipe[], userId: string): Promise<boolean> {
    if (loaded.length === 0) return true
    const mine = round
    const startedAt = host.tick()
    const stored = await storage.renewSavedRecipes(userId, loaded)
    const kept = stored ?? renewed([...places.value.values()], loaded)
    const allKept = kept.length === loaded.length
    // Whatever began meanwhile sees what was stored.
    if (mine !== round) return allKept
    const copies = byId(kept)
    const next = new Map(places.value)
    for (const { id } of loaded) {
      if ((touched.get(id) ?? 0) > startedAt) continue
      const copy = copies.get(id)
      if (copy) next.set(id, copy)
      else next.delete(id)
    }
    places.value = next
    return allKept
  }

  function drop(ids: string[], userId = host.currentUserId()) {
    if (ids.length === 0) return
    const next = new Map(places.value)
    const at = host.tick()
    for (const id of ids) {
      next.delete(id)
      touched.set(id, at)
    }
    places.value = next
    if (userId) void storage.removeSavedRecipes(userId, ids)
  }

  /** The user saved `recipe` here: the version they see is on the device at once. */
  function add(recipe: Recipe, savedAt: string, asked: Asked) {
    // Left a household meanwhile: it may be readable no more. The next
    // collection knows.
    if (asked.at < clearedAt || !asked.userId) return
    const copy: SavedCopy = { id: recipe.id, savedAt, recipe: asCopy(recipe) }
    places.value = new Map(places.value).set(copy.id, copy)
    touched.set(copy.id, host.tick())
    void storage.addSavedRecipe(asked.userId, copy)
  }

  /**
   * The server answered someone else's recipe: a copy of it is renewed, or
   * goes if it is not saved (any more). Answers whether that settles it:
   * false for one that is saved but has no place here, e.g. saved on another
   * device a moment ago. The next collection brings it.
   */
  async function opened(recipe: Recipe, asked: Asked): Promise<boolean> {
    if (!asked.userId || outdated(recipe.id, asked)) return true
    if (recipe.saved) return renew([recipe], asked.userId)
    drop([recipe.id], asked.userId)
    return true
  }

  /** The server says that this recipe is gone, or not for this user to read. */
  function gone(id: string, asked: Asked) {
    if (!outdated(id, asked)) drop([id], asked.userId)
  }

  /**
   * The user left a household or was removed: all copies go at once, the next
   * collection brings back the ones they may still read. Which these are is
   * for the server to say.
   */
  function clear() {
    const userId = host.currentUserId()
    round++
    clearedAt = host.tick()
    places.value = new Map()
    touched.clear()
    latest = null
    if (userId) void storage.removeSavedRecipes(userId, 'all')
  }

  /**
   * The database opened only now (LocalData.onOpenedLate): it has none of
   * what happened since the start. May run twice.
   */
  async function openedLate() {
    if (latest) return update(latest.summaries, latest.asked)
    const userId = host.currentUserId()
    if (!userId) return
    const dropped = [...touched.keys()].filter((id) => !places.value.has(id))
    if (clearedAt > 0) void storage.removeSavedRecipes(userId, 'all')
    else if (dropped.length > 0) void storage.removeSavedRecipes(userId, dropped)
    await restore()
  }

  const copies = computed<SavedCopy[]>(() =>
    [...places.value.values()]
      .filter((place): place is SavedCopy => place.recipe !== null)
      .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)),
  )

  return {
    /** The copies that are there, last saved first. */
    copies,
    get: (id: string): Recipe | null => places.value.get(id)?.recipe ?? null,
    restore,
    update,
    add,
    drop,
    opened,
    gone,
    clear,
    openedLate,
    reset,
  }
}
