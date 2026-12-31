import { computed, shallowRef } from 'vue'

import type { RecipesService } from '@/services/api/recipes'
import {
  asCopy,
  isNewer,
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

/** When the server was asked for something, and for whom. */
export interface Asked {
  /** The clock of the store: in this tab, what came first is certain. */
  at: number
  /** The clock of the device, which all tabs share (isNewer). */
  time: number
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
 * (adopt), opening it finds it gone or not saved (gone, opened), the user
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
  // Bumped by whatever replaces all places: reading the device or loading
  // for the ones before ends.
  let round = 0
  // Bumped when all copies go (reset, clear): no answer from before counts.
  let era = 0
  // The last collection taken over, to do it again when the database opens
  // late, and what is to be loaded for it, known once the device has answered.
  let latest: {
    summaries: RecipeSummary[]
    asked: Asked
    missing: Promise<string[]>
  } | null = null
  // Whether the device took the last collection. If not, e.g. because it is
  // full, a place missing there does not mean that another tab removed it.
  let deviceFollows = true
  // The batches that could not be loaded, the one that failed last at the end.
  let failed: string[][] = []

  const outdated = (id: string, asked: Asked) =>
    asked.at < clearedAt || (touched.get(id) ?? 0) > asked.at

  function reset() {
    round++
    era++
    places.value = new Map()
    touched.clear()
    clearedAt = 0
    latest = null
    deviceFollows = true
    failed = []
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
   * Takes over the collection the server answered: the copies it no longer
   * names as saved go. load() brings what is missing or changed.
   */
  function adopt(summaries: RecipeSummary[], asked: Asked) {
    const { userId, time } = asked
    if (!userId || asked.at < clearedAt) return
    for (const [id, at] of touched) if (at <= asked.at) touched.delete(id)
    const mine = ++round
    const startedAt = host.tick()
    const wanted = wantedNow(summaries, asked)
    places.value = byId(reconciled([...places.value.values()], wanted, time))
    const missing = storage.syncSavedRecipes(userId, wanted, time).then((stored) => {
      if (mine !== round) return []
      deviceFollows = stored !== null
      if (stored) followDevice(stored, wanted, startedAt, time)
      // What only this tab has is loaded again, to store it.
      return missingFrom(stored ?? [...places.value.values()], wanted)
    })
    latest = { summaries, asked, missing }
  }

  // The places as the device has them. A text that is only here stays (the
  // device could not store it), and so does what changed here since.
  function followDevice(
    stored: SavedPlace[],
    wanted: WantedCopy[],
    startedAt: number,
    askedTime: number,
  ) {
    const serverSeqs = new Map(wanted.map(({ id, serverSeq }) => [id, serverSeq]))
    // Which text: one newer than the collection, or else the one it names.
    const best = (place: SavedPlace): SavedPlace => {
      const loaded = [place, places.value.get(place.id)].filter((p) => p?.recipe)
      const { asOf, recipe } =
        loaded.find((p) => p && isNewer(p, askedTime)) ??
        loaded.find((p) => p?.recipe?.serverSeq === serverSeqs.get(place.id)) ??
        loaded[0] ??
        place
      return { ...place, asOf, recipe }
    }
    const next = byId(stored.map(best))
    for (const [id, at] of touched) {
      if (at <= startedAt) continue
      const place = places.value.get(id)
      if (place) next.set(id, place)
      else next.delete(id)
    }
    places.value = next
  }

  // What to ask for, last saved first. What failed before comes last and
  // apart from the others: loading ends at the first failure, so a request
  // that always fails would otherwise keep back all the rest.
  function batchesOf(ids: string[]): string[][] {
    const missing = new Set(ids)
    const again = failed.map((batch) => batch.filter((id) => missing.has(id)))
    const before = new Set(failed.flat())
    const fresh = ids.filter((id) => !before.has(id))
    const batches: string[][] = []
    for (let i = 0; i < fresh.length; i += SAVED_RECIPES_PER_GET) {
      batches.push(fresh.slice(i, i + SAVED_RECIPES_PER_GET))
    }
    return [...batches, ...again]
  }

  // `batch` is loaded or failed: takes it off the failed ones.
  function settled(batch: string[]) {
    const ids = new Set(batch)
    failed = failed.map((b) => b.filter((id) => !ids.has(id))).filter((b) => b.length > 0)
  }

  /**
   * Loads what the last collection wants and is missing or changed here, in
   * the background: one batch after the other, each stored at once. A newer
   * collection ends it, what a failure leaves out comes with the next one.
   */
  async function load() {
    if (!latest) return
    const { missing, asked: collected } = latest
    // Only once, also if the database opens late in between (openedLate).
    latest.missing = Promise.resolve([])
    const mine = round
    const startEra = era
    for (const ids of batchesOf(await missing)) {
      if (mine !== round) return
      const batch = ids.filter((id) => places.value.has(id))
      if (batch.length === 0) continue
      const asked = { at: host.tick(), time: Date.now(), userId: collected.userId }
      try {
        const loaded = await service.getMany(batch)
        if (startEra !== era) return
        const saved = loaded.filter((recipe) => recipe.saved && !outdated(recipe.id, asked))
        // Not answered or not saved: that changed since the collection. A
        // newer collection knows better.
        const kept = byId(saved)
        const others = batch.filter((id) => !kept.has(id))
        if (mine === round) dropFor(asked, others)
        settled(batch)
        await renew(saved, asked)
      } catch (err) {
        if (startEra !== era) return
        settled(batch)
        failed.push(batch)
        console.warn('recipes: could not load all saved recipes', err)
        return
      }
    }
  }

  // Stores loaded recipes where they still have a place, here and on the
  // device, unless there is a newer text. Answers whether all had a place.
  async function renew(loaded: Recipe[], { userId, time }: Asked): Promise<boolean> {
    if (loaded.length === 0 || !userId) return true
    const mine = round
    const startEra = era
    const startedAt = host.tick()
    const stored = await storage.renewSavedRecipes(userId, loaded, time)
    if (startEra !== era) return true
    const copies = byId(
      stored && deviceFollows ? [] : renewed([...places.value.values()], loaded, time),
    )
    for (const place of stored ?? []) copies.set(place.id, place)
    const next = new Map(places.value)
    for (const { id } of loaded) {
      if ((touched.get(id) ?? 0) > startedAt) continue
      // A collection taken over meanwhile has removed it.
      if (mine !== round && !next.has(id)) continue
      const copy = copies.get(id)
      if (copy) next.set(id, copy)
      else next.delete(id)
    }
    places.value = next
    return copies.size === loaded.length
  }

  function forget(ids: string[]) {
    const next = new Map(places.value)
    const at = host.tick()
    for (const id of ids) {
      next.delete(id)
      touched.set(id, at)
    }
    places.value = next
  }

  /** The user took the bookmark away. */
  function drop(id: string) {
    const userId = host.currentUserId()
    forget([id])
    if (userId) void storage.removeSavedRecipes(userId, [id])
  }

  // The server did not answer these, or not as saved.
  function dropFor(asked: Asked, ids: string[]) {
    const gone = ids.filter((id) => {
      const place = places.value.get(id)
      return !outdated(id, asked) && !(place && isNewer(place, asked.time))
    })
    if (gone.length === 0) return
    forget(gone)
    if (asked.userId) void storage.removeSavedRecipes(asked.userId, gone, asked.time)
  }

  /** The user saved `recipe` here: the version they see is on the device at once. */
  function add(recipe: Recipe, savedAt: string, asked: Asked) {
    // Left a household meanwhile: it may be readable no more. The next
    // collection knows.
    if (asked.at < clearedAt || !asked.userId) return
    const copy: SavedCopy = { id: recipe.id, savedAt, asOf: Date.now(), recipe: asCopy(recipe) }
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
    if (recipe.saved) return renew([recipe], asked)
    dropFor(asked, [recipe.id])
    return true
  }

  /** The server says that this recipe is gone, or not for this user to read. */
  function gone(id: string, asked: Asked) {
    dropFor(asked, [id])
  }

  /**
   * The user left a household or was removed: all copies go at once, the next
   * collection brings back the ones they may still read. Which these are is
   * for the server to say.
   */
  function clear() {
    const userId = host.currentUserId()
    round++
    era++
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
    if (latest) {
      adopt(latest.summaries, latest.asked)
      return load()
    }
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
    adopt,
    load,
    add,
    drop,
    opened,
    gone,
    clear,
    openedLate,
    reset,
  }
}
