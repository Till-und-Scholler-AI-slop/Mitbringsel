import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore } from 'idb'

import type { RecipeDraft } from '@/services/recipeContent'
import { withImageDefaults } from '@/services/recipeImage'
import type { ImageEntry } from '@/services/recipeImageChange'
import type { RecipeTitle } from '@/services/recipeOrigin'
import {
  isNewer,
  reconciled,
  renewed,
  type SavedCopy,
  type SavedPlace,
  type WantedCopy,
} from '@/services/savedRecipes'
import { keyBetween } from '@/services/sortKey'
import {
  addPendingWipe,
  readPendingWipes,
  removePendingWipes,
} from '@/services/storage/pendingWipes'
import type { OutboxChange, OutboxEntry } from '@/services/sync/outbox'
import { compareCreatedAt, newerByServerSeq } from '@/stores/storeHelpers'
import type {
  Group,
  Item,
  ItemSuggestion,
  List,
  MeResponse,
  Recipe,
  RecipeImageState,
} from '@/types/api'

/**
 * Keeps the data of the signed-in user in IndexedDB, so the app can start
 * and show households, lists and items without a network (ADR 0006).
 *
 * The storage belongs to one user at a time: the stored profile ("me") names
 * the owner. Claiming it for another user removes everything first, so the
 * data of two users never sits on one device side by side. Every read and
 * write names the user it is for and does nothing if that user is not the
 * owner (anymore), for example when a load of the previous user finishes
 * after a switch.
 *
 * It saves whole states, one per household (lists) or list (items), the
 * same way the stores merge whole responses. Only the lists can also change
 * one by one (updateLists), as another tab may know more of them. Next to
 * them it keeps the outbox: the item changes not sent yet, in the order they
 * were made. The user's own recipes and their drafts are kept one entry per
 * recipe instead, so saving one recipe does not write all of them again. So
 * are the recipes of others the user saved, in a store of their own: what is
 * in `recipes` counts as the user's own.
 *
 * Like the signed-in marker, it never throws: without IndexedDB (blocked
 * site data, some private windows) the app keeps working online, it just
 * cannot start offline. Reads then return null.
 *
 * The same goes for a database that a newer app version has upgraded (an old
 * tab next to a new one, or a rollback): this version must not touch it,
 * because the outbox may hold changes it does not know. The exceptions are
 * the ways out of the account (#483): `clear`, `claim` of another user, and
 * the reads with `anyVersion`.
 *
 * And the same goes, for a while, for a database that does not open: a tab
 * of an older app version that does not close its connection, e.g. because
 * the browser froze it in the background, blocks the upgrade (#489). A tab
 * frozen in the middle of a transaction counts the same, as nothing else gets
 * through until that one ends (#559); only when opening, not later. Nobody
 * waits longer than OPEN_TIMEOUT_MS for it. What is read then is null, what
 * is written is dropped, only `clear` is made up for. The request to open
 * stays, so the database opens as soon as the other tab is gone;
 * `onOpenedLate` tells.
 */
export interface LocalData {
  // The profile of the owner, or null if there is none. Needs no user: the
  // app reads it to start without a network, before it knows who is signed in.
  readMe(options?: ReadOptions): Promise<MeResponse | null>
  // Makes me.id the owner and stores the profile. Removes all data first if
  // it belonged to another user. A database of a newer app version gets no
  // new owner, but the data of another user goes from it too.
  claim(me: MeResponse): Promise<void>

  readGroups(userId: string): Promise<Group[] | null>
  writeGroups(userId: string, groups: Group[]): Promise<void>

  // The lists of one household, archived ones included. Writing them removes
  // the stored items of lists that are no longer among them, and removing
  // them removes the stored items of all their lists, so no items outlive
  // their list.
  readLists(userId: string, groupId: string): Promise<List[] | null>
  writeLists(userId: string, groupId: string, lists: List[]): Promise<void>
  removeLists(userId: string, groupId: string): Promise<void>
  // Changes single lists and leaves the others as they are: a tab with an
  // older state must not remove what another tab stored (issue #605). Of a
  // list in `put` the state with the greater serverSeq stays; the lists of
  // `removeIds` go with their items. Does nothing if no lists of the
  // household are stored: these few would count as all of them.
  updateLists(userId: string, groupId: string, put: List[], removeIds: string[]): Promise<void>

  readItems(userId: string, listId: string): Promise<Item[] | null>
  writeItems(userId: string, listId: string, items: Item[]): Promise<void>
  removeItems(userId: string, listId: string): Promise<void>

  readSuggestions(userId: string, groupId: string): Promise<ItemSuggestion[] | null>
  writeSuggestions(userId: string, groupId: string, suggestions: ItemSuggestion[]): Promise<void>
  removeSuggestions(userId: string, groupId: string): Promise<void>

  // Appends a change to the outbox and answers its sequence number, which
  // orders it after every change added before. null if it was not stored
  // (no IndexedDB, not the owner).
  addOutbox(
    userId: string,
    change: OutboxChange,
    queuedAt: number,
    hold?: string,
  ): Promise<number | null>
  // The outbox in order, oldest first.
  readOutbox(userId: string, options?: ReadOptions): Promise<OutboxEntry[] | null>
  removeOutbox(userId: string, seq: number): Promise<void>

  // The user's own recipes, in no particular order.
  readRecipes(userId: string, options?: ReadOptions): Promise<Recipe[] | null>
  // Stores the recipes of `put` (replacing those with the same ID) and
  // removes those of `removeIds`, in one transaction.
  writeRecipes(userId: string, put: Recipe[], removeIds: string[]): Promise<void>

  // The recipe drafts of this device, in no particular order.
  readRecipeDrafts(userId: string, options?: ReadOptions): Promise<RecipeDraft[] | null>
  // Stores a draft, replacing the one with the same ID.
  writeRecipeDraft(userId: string, draft: RecipeDraft): Promise<void>
  removeRecipeDraft(userId: string, id: string): Promise<void>

  // The names of the recipes of others the user may read, and nothing else of
  // them (issue #527). Writing replaces all of them, so a recipe that is no
  // longer readable leaves the device with the next state.
  readRecipeTitles(userId: string): Promise<RecipeTitle[] | null>
  writeRecipeTitles(userId: string, titles: RecipeTitle[]): Promise<void>

  // The recipes of others the user saved (#652), also those that wait to be
  // loaded, in no particular order.
  readSavedRecipes(userId: string): Promise<SavedPlace[] | null>
  // Brings them to what the server named when asked at `askedTime` (`wanted`,
  // all of them): removes the others, takes over what changed without the
  // text, and makes a place for new ones. In one transaction on what is
  // stored, so it does not matter what this tab knew. Places newer than the
  // question stay (isNewer). Answers the places after it, null if they could
  // not be written, e.g. on a full device: the others are removed even then.
  syncSavedRecipes(
    userId: string,
    wanted: WantedCopy[],
    askedTime: number,
  ): Promise<SavedPlace[] | null>
  // Stores a recipe the user just saved, whether it had a place or not.
  addSavedRecipe(userId: string, copy: SavedCopy): Promise<void>
  // Stores recipes loaded with a request sent at `askedTime`, where they still
  // have a place without a newer text. Answers the places they have after it:
  // the others were removed since they were asked for, maybe by another tab.
  renewSavedRecipes(
    userId: string,
    loaded: Recipe[],
    askedTime: number,
  ): Promise<SavedPlace[] | null>
  // With `askedTime` because of an answer to a question from then: newer
  // places stay. Without it (the user did it) they go in any case.
  removeSavedRecipes(userId: string, ids: string[] | 'all', askedTime?: number): Promise<void>

  // The changes of recipe images not sent yet, one entry per recipe.
  readRecipeImages(userId: string, options?: ReadOptions): Promise<ImageEntry[] | null>
  // Replaces the entry of a recipe with what `change` makes of it (undefined:
  // none), in one transaction, so another tab cannot write in between.
  // Answers whether it is stored: a photo is large enough for a full device.
  updateRecipeImage(
    userId: string,
    id: string,
    change: (entry: ImageEntry | undefined) => ImageEntry | undefined,
  ): Promise<boolean>

  // Removes everything, the owner too (explicit logout), also from a
  // database of a newer app version. If that fails, the data of userId (who
  // signs out) goes as soon as any tab opens the database, before it is used.
  clear(userId?: string): Promise<void>

  // Calls listener once the database works after all, although calls gave up
  // on it before: what this tab holds in memory can be stored now. Called a
  // second time after the first claim: until then the database may belong to
  // someone else or to nobody, and writes for the user did nothing. So a
  // listener has to stand two calls, and the first one may store nothing.
  // Every store that keeps unsent data on the device needs one
  // (docs/sync/offline.md). Answers a function that ends this.
  onOpenedLate(listener: () => void): () => void
}

export interface ReadOptions {
  // Also reads a database that a newer app version has upgraded. Only to find
  // out whose data it is and what would be lost: the values may have a shape
  // this version does not know, so never send them or write them back.
  anyVersion?: boolean
}

export const LOCAL_DATA_DB_NAME = 'mitbringsel'
// 2: added the outbox store.
// 3: added the suggestions store.
// 4: added the recipes and recipeDrafts stores.
// 5: no new store, but the outbox may hold an addBatch. A tab that still runs
//    an older app version does not know that kind and would drop the entry
//    unsent. The newer version closes its connection (blocking) and keeps it
//    from opening another one, so it cannot reach the entry.
// 6: no new store either: the outbox may hold a setCategory (ADR 0020).
// 7: added the recipeImages store.
// 8: added the recipeTitles store.
// 9: added the savedRecipes store.
export const LOCAL_DATA_DB_VERSION = 9
// How long a call waits for the database to open. Opening takes a few
// milliseconds; only if another tab blocks an upgrade, or holds a transaction
// that does not end, it may take for ever.
// If that tab is frozen, no `blocked` event comes (seen in Chrome), nor does
// one for the second tab that waits, so there only the time tells.
export const OPEN_TIMEOUT_MS = 3000
const ME_KEY = 'me'
// The single key of the groups store: the user has one list of households.
const GROUPS_KEY = 'all'
// The single key of the recipeTitles store.
const TITLES_KEY = 'all'

// The object stores. Keys are out of line: a value is a whole array, its key
// the household or list it belongs to. The recipe stores are the exception:
// one value per recipe, with its ID as the key (in line, keyPath id).
interface Schema extends DBSchema {
  meta: { key: typeof ME_KEY; value: MeResponse }
  groups: { key: typeof GROUPS_KEY; value: Group[] }
  lists: { key: string; value: List[] } // by group ID
  items: { key: string; value: Item[] } // by list ID
  // By a sequence number IndexedDB counts up (autoIncrement), so the keys
  // keep the order in which the changes were added.
  outbox: { key: number; value: StoredChange }
  suggestions: { key: string; value: ItemSuggestion[] } // by group ID
  recipes: { key: string; value: StoredRecipe } // by recipe ID
  recipeDrafts: { key: string; value: RecipeDraft } // by recipe ID
  recipeImages: { key: string; value: ImageEntry } // by recipe ID
  recipeTitles: { key: typeof TITLES_KEY; value: RecipeTitle[] }
  savedRecipes: { key: string; value: SavedPlace } // by recipe ID
}

// An item as stored on the device: older app versions lacked updatedBy and
// updatedAt (ADR 0008), which normalizeItem fills from createdBy/createdAt,
// and sortKey (ADR 0014), which withSortKeys fills.
type StoredItem = Omit<Item, 'updatedBy' | 'updatedAt' | 'sortKey'> &
  Partial<Pick<Item, 'updatedBy' | 'updatedAt' | 'sortKey'>>
// A stored item after normalizeItem, still maybe without sortKey.
type UnkeyedItem = Omit<Item, 'sortKey'> & Partial<Pick<Item, 'sortKey'>>

function normalizeItem(item: StoredItem): UnkeyedItem {
  if (item.updatedBy !== undefined && item.updatedAt !== undefined) {
    return item as UnkeyedItem
  }
  return {
    ...item,
    // Keep an explicit null on updatedBy (the person deleted their account).
    updatedBy: item.updatedBy === undefined ? item.createdBy : item.updatedBy,
    updatedAt: item.updatedAt ?? item.createdAt,
  }
}

// Gives the stored items of one list that have no sortKey (stored before
// the app knew keys) keys in the old order (createdAt, then ID), appending
// one after the other, from a0 on (a0, a1, …), or after the greatest key if
// some items have one. The same chain as the migration on the server, but
// without its tombstones and later moves, so the keys of the server may be
// higher; they only hold until the next load answers with the real keys.
// Until then the list keeps its old order. Nothing is written back.
function withSortKeys(items: UnkeyedItem[]): Item[] {
  let last: string | null = null
  for (const { sortKey } of items) {
    if (sortKey !== undefined && (last === null || sortKey > last)) last = sortKey
  }
  const keys = new Map<string, string>()
  for (const item of items.filter((i) => i.sortKey === undefined).sort(compareCreatedAt)) {
    last = keyBetween(last, null)
    keys.set(item.id, last)
  }
  return items.map((item) =>
    item.sortKey === undefined ? { ...item, sortKey: keys.get(item.id)! } : (item as Item),
  )
}

// A recipe as stored on the device: app versions from before the images
// (ADR 0018) lacked image and imageSeq (withImageDefaults).
type StoredRecipe = Omit<Recipe, 'image' | 'imageSeq'> & Partial<RecipeImageState>

// An outbox entry as stored; its seq is the key.
type StoredChange = Omit<OutboxEntry, 'seq'>

type DataStore =
  'groups' | 'lists' | 'items' | 'outbox' | 'suggestions' | 'recipeTitles' | RecipeStore
// The stores with one value per recipe.
type RecipeStore = 'recipes' | 'recipeDrafts' | 'recipeImages' | 'savedRecipes'

type DB = IDBPDatabase<Schema>
type OutboxStore<Mode extends 'readonly' | 'readwrite'> = IDBPObjectStore<
  Schema,
  ('meta' | 'outbox')[],
  'outbox',
  Mode
>
type ListsStore<S extends 'lists' | 'items'> = IDBPObjectStore<
  Schema,
  ('meta' | 'lists' | 'items')[],
  S,
  'readwrite'
>
type OwnedStore<S extends RecipeStore, Mode extends 'readonly' | 'readwrite'> = IDBPObjectStore<
  Schema,
  ('meta' | S)[],
  S,
  Mode
>

function warn(action: string, err: unknown) {
  console.warn(`local data: ${action} failed`, err)
}

// A plain copy of data from a store. IndexedDB cannot clone Vue's reactive
// proxies (DataCloneError); the data came as JSON, so JSON copies it fully.
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// Whether nothing changed but maybe the text, which only comes loaded.
function sameDetails(a: SavedPlace, b: SavedPlace): boolean {
  const details = ({ savedAt, recipe }: SavedPlace) =>
    JSON.stringify([savedAt, recipe?.author, recipe?.image, recipe?.imageSeq])
  return details(a) === details(b)
}

// Settles like p, but rejects if that takes longer than ms or giveUp() is
// called before. p itself goes on.
function withinTimeout<T>(p: Promise<T>, ms: number): { promise: Promise<T>; giveUp: () => void } {
  let giveUp = () => {}
  const promise = new Promise<T>((resolve, reject) => {
    giveUp = () => reject(new Error('the database does not open, another tab may block it'))
    const timer = setTimeout(giveUp, ms)
    p.then(resolve, reject).finally(() => clearTimeout(timer))
  })
  return { promise, giveUp }
}

// Waits until a transaction gets through. Another tab may hold one that never
// ends, because the browser froze that tab in the middle of it: the database
// opens then, but every later transaction waits (#559). On all stores and
// 'readwrite', so that it waits for whatever claim() would wait for.
async function getsThrough(d: DB) {
  const tx = d.transaction([...d.objectStoreNames], 'readwrite')
  await inTx(tx, () => tx.objectStore('meta').getKey(ME_KEY))
}

// Removes the data of a user who signed out while the database did not open
// (pendingWipes). Only if it is still theirs: someone else may own it by now.
async function wipeSignedOut(d: DB) {
  if (readPendingWipes().length === 0) return
  const stores = [...d.objectStoreNames]
  const tx = d.transaction(stores, 'readwrite')
  const wiped = await inTx(tx, async () => {
    const owner = await tx.objectStore('meta').get(ME_KEY)
    // Read again inside the transaction: another tab may have done it while
    // this one waited for its turn.
    const userIds = readPendingWipes()
    if (owner && userIds.includes(owner.id)) {
      await Promise.all(stores.map((s) => tx.objectStore(s).clear()))
    }
    return userIds
  })
  removePendingWipes(wiped)
}

// Waits for fn and for the transaction to commit. Both promises get a
// handler at once, so a failed request does not leave the rejected
// tx.done unhandled.
async function inTx<T>(tx: { done: Promise<void> }, fn: () => Promise<T>): Promise<T> {
  const [result] = await Promise.all([fn(), tx.done])
  return result
}

// `version` is for tests, which open the database like an older app version,
// and so is `openTimeoutMs`.
export function createLocalData(
  name = LOCAL_DATA_DB_NAME,
  version = LOCAL_DATA_DB_VERSION,
  openTimeoutMs = OPEN_TIMEOUT_MS,
): LocalData {
  // The open connection, shared by all calls. null after a failure or when
  // the browser closed it, so the next call tries again. While it opens, all
  // calls share one time limit; after it they fail at once, until it is open.
  let connection: { db: Promise<DB> } | null = null
  const lateListeners = new Set<() => void>()
  // Whether the database opened late and nobody claimed it since.
  let unclaimed = false

  function db(): Promise<DB> {
    if (connection) return connection.db
    const forget = () => {
      if (connection === current) connection = null
    }
    const opened = openDB<Schema>(name, version, {
      // Runs for a new database (oldVersion 0) and for one of an older app
      // version. Each step adds what its version brought, so an upgrade
      // keeps the data of the steps before.
      upgrade(database, oldVersion, _newVersion, transaction) {
        // An aborted upgrade rejects openDB. Unhandled here, it would be an
        // uncaught error on top of that.
        transaction.done.catch(() => {})
        if (oldVersion < 1) {
          database.createObjectStore('meta')
          database.createObjectStore('groups')
          database.createObjectStore('lists')
          database.createObjectStore('items')
        }
        if (oldVersion < 2) {
          database.createObjectStore('outbox', { autoIncrement: true })
        }
        if (oldVersion < 3) {
          database.createObjectStore('suggestions')
        }
        if (oldVersion < 4) {
          database.createObjectStore('recipes', { keyPath: 'id' })
          database.createObjectStore('recipeDrafts', { keyPath: 'id' })
        }
        // `version` too: a test that opens an older one gets it without this.
        if (oldVersion < 7 && version >= 7) {
          database.createObjectStore('recipeImages', { keyPath: 'id' })
        }
        if (oldVersion < 8 && version >= 8) {
          database.createObjectStore('recipeTitles')
        }
        if (oldVersion < 9 && version >= 9) {
          database.createObjectStore('savedRecipes', { keyPath: 'id' })
        }
      },
      // Another tab was asked to close its connection and did not. Our own
      // tabs do so at once (blocking), so waiting on would hardly help.
      blocked: () => limited.giveUp(),
      // Another tab wants a newer version (a new app version): close this
      // connection so it can upgrade. The next call opens the new version.
      blocking(_current, _blocked, event) {
        ;(event.target as IDBDatabase).close()
        forget()
      },
      terminated: forget,
    }).then(async (d) => {
      try {
        await getsThrough(d)
        await wipeSignedOut(d)
      } catch (err) {
        // Nobody may read what should be gone. The next call tries again.
        d.close()
        throw err
      }
      return d
    })
    const limited = withinTimeout(opened, openTimeoutMs)
    const current = { db: limited.promise }
    connection = current
    let late = false
    limited.promise.catch(() => (late = true))
    opened.then(() => {
      if (!late || connection !== current) return
      current.db = opened
      unclaimed = true
      notifyLate()
    }, forget)
    return current.db
  }

  function notifyLate() {
    for (const listener of [...lateListeners]) listener()
  }

  // Runs fn on the database even if a newer app version has upgraded it.
  // Opening without a version takes the database as it is. Unlike deleting
  // it, that waits for no other tab to close its connection.
  async function onAnyVersion<T>(fn: (d: DB) => Promise<T>): Promise<T> {
    let d: DB
    try {
      d = await db()
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'VersionError')) throw err
      const opened = openDB<Schema>(name).then(async (d) => {
        try {
          await getsThrough(d)
        } catch (err) {
          d.close()
          throw err
        }
        return d
      })
      let newer: DB
      try {
        // This may wait as well: for a tab that is upgrading it once more, or
        // for one that holds a transaction.
        newer = await withinTimeout(opened, openTimeoutMs).promise
      } catch (err) {
        opened.then((late) => late.close()).catch(() => {})
        throw err
      }
      try {
        return await fn(newer)
      } finally {
        newer.close()
      }
    }
    return fn(d)
  }

  // Runs fn and turns every failure into a warning and the fallback. A
  // browser without IndexedDB at all is a state, not a failure: no warning.
  async function safely<T>(
    action: string,
    fallback: T,
    fn: (d: DB) => Promise<T>,
    { anyVersion = false }: ReadOptions = {},
  ): Promise<T> {
    if (typeof indexedDB === 'undefined') {
      return fallback
    }
    try {
      return await (anyVersion ? onAnyVersion(fn) : fn(await db()))
    } catch (err) {
      warn(action, err)
      return fallback
    }
  }

  // Reads key from store if userId owns the storage. Owner and data are read
  // in one transaction, so a claim by another user cannot slip in between.
  function read<S extends DataStore>(
    store: S,
    userId: string,
    key: Schema[S]['key'],
  ): Promise<Schema[S]['value'] | null> {
    return safely(`read ${store}`, null, async (d) => {
      const tx = d.transaction(['meta', store])
      return inTx(tx, async () => {
        const me = await tx.objectStore('meta').get(ME_KEY)
        if (me?.id !== userId) return null
        return (await tx.objectStore(store).get(key)) ?? null
      })
    })
  }

  // Writes value under key (or deletes key for undefined) if userId owns
  // the storage, in the same transaction as the check.
  function write<S extends DataStore>(
    store: S,
    userId: string,
    key: Schema[S]['key'],
    value: Schema[S]['value'] | undefined,
  ): Promise<void> {
    const copy = value === undefined ? undefined : plain(value)
    return safely(`write ${store}`, undefined, async (d) => {
      const tx = d.transaction(['meta', store], 'readwrite')
      await inTx(tx, async () => {
        const me = await tx.objectStore('meta').get(ME_KEY)
        if (me?.id !== userId) return
        const target = tx.objectStore(store)
        await (copy === undefined ? target.delete(key) : target.put(copy, key))
      })
    })
  }

  // Runs fn in a transaction on the lists and items if userId owns the storage.
  function onLists(
    action: string,
    userId: string,
    fn: (lists: ListsStore<'lists'>, items: ListsStore<'items'>) => Promise<void>,
  ): Promise<void> {
    return safely(action, undefined, async (d) => {
      const tx = d.transaction(['meta', 'lists', 'items'], 'readwrite')
      await inTx(tx, async () => {
        const me = await tx.objectStore('meta').get(ME_KEY)
        if (me?.id !== userId) return
        await fn(tx.objectStore('lists'), tx.objectStore('items'))
      })
    })
  }

  // Replaces the lists of a household (or removes them for undefined). The
  // items of every list that was stored before and is not in the new state
  // go too, in the same transaction: nothing else would ever remove them, as
  // the app no longer knows the list.
  function writeListsOf(userId: string, groupId: string, lists: List[] | undefined): Promise<void> {
    const copy = lists === undefined ? undefined : plain(lists)
    return onLists('write lists', userId, async (target, items) => {
      const kept = new Set((copy ?? []).map((list) => list.id))
      const dropped = ((await target.get(groupId)) ?? []).filter((list) => !kept.has(list.id))
      await Promise.all(dropped.map((list) => items.delete(list.id)))
      await (copy === undefined ? target.delete(groupId) : target.put(copy, groupId))
    })
  }

  // Runs fn in a transaction on the outbox if userId owns the storage, and
  // answers fallback otherwise.
  function onOutbox<T, Mode extends 'readonly' | 'readwrite'>(
    action: string,
    userId: string,
    mode: Mode,
    fallback: T,
    fn: (outbox: OutboxStore<Mode>) => Promise<T>,
    options?: ReadOptions,
  ): Promise<T> {
    const run = async (d: DB) => {
      const tx = d.transaction(['meta', 'outbox'], mode)
      return inTx(tx, async () => {
        const me = await tx.objectStore('meta').get(ME_KEY)
        if (me?.id !== userId) return fallback
        return fn(tx.objectStore('outbox'))
      })
    }
    return safely(action, fallback, run, options)
  }

  // Runs fn in a transaction on one of the recipe stores if userId owns
  // the storage, and answers fallback otherwise.
  function onRecipeStore<S extends RecipeStore, T, Mode extends 'readonly' | 'readwrite'>(
    store: S,
    action: string,
    userId: string,
    mode: Mode,
    fallback: T,
    fn: (target: OwnedStore<S, Mode>) => Promise<T>,
    options?: ReadOptions,
  ): Promise<T> {
    const run = async (d: DB) => {
      const tx = d.transaction(['meta', store], mode)
      return inTx(tx, async () => {
        const me = await tx.objectStore('meta').get(ME_KEY)
        if (me?.id !== userId) return fallback
        return fn(tx.objectStore(store))
      })
    }
    return safely(action, fallback, run, options)
  }

  // Removes the saved recipes that `goes` picks, except those newer than the
  // question (`askedTime`) whose answer says so. Without a question, all.
  function removeSaved(
    userId: string,
    goes: (id: string) => boolean,
    askedTime = Infinity,
  ): Promise<void> {
    return onRecipeStore(
      'savedRecipes',
      'remove saved recipes',
      userId,
      'readwrite',
      undefined,
      async (target) => {
        const ids = (await target.getAllKeys()).filter(goes)
        await Promise.all(
          ids.map(async (id) => {
            const place = await target.get(id)
            if (place && !isNewer(place, askedTime)) await target.delete(id)
          }),
        )
      },
    )
  }

  return {
    readMe: (options) =>
      safely('read me', null, async (d) => (await d.get('meta', ME_KEY)) ?? null, options),

    claim(me) {
      const copy = plain(me)
      const run = async (d: DB) => {
        // All stores the database has, also those of a newer app version.
        const stores = [...d.objectStoreNames]
        const tx = d.transaction(stores, 'readwrite')
        const signedOut = await inTx(tx, async () => {
          const meta = tx.objectStore('meta')
          const previous = await meta.get(ME_KEY)
          // The same user may have signed out before, while the database did
          // not open. If that were left to the next opening, it would remove
          // what they store from now on.
          const userIds = readPendingWipes()
          if (previous && (previous.id !== copy.id || userIds.includes(previous.id))) {
            await Promise.all(stores.map((s) => tx.objectStore(s).clear()))
          }
          if (d.version <= version) await meta.put(copy, ME_KEY)
          return userIds
        })
        if (signedOut.length > 0) removePendingWipes(signedOut)
        if (!unclaimed) return
        unclaimed = false
        // Also if the user owned it already: another waiting tab may have
        // claimed it for them after this tab was told the first time.
        notifyLate()
      }
      return safely('claim', undefined, run, { anyVersion: true })
    },

    readGroups: (userId) => read('groups', userId, GROUPS_KEY),
    writeGroups: (userId, groups) => write('groups', userId, GROUPS_KEY, groups),

    readLists: (userId, groupId) => read('lists', userId, groupId),
    writeLists: (userId, groupId, lists) => writeListsOf(userId, groupId, lists),
    removeLists: (userId, groupId) => writeListsOf(userId, groupId, undefined),
    updateLists(userId, groupId, put, removeIds) {
      const copies = plain(put)
      return onLists('update lists', userId, async (target, items) => {
        const stored = await target.get(groupId)
        if (!stored) return
        const lists = new Map(stored.map((list) => [list.id, list]))
        for (const list of copies) {
          lists.set(list.id, newerByServerSeq(lists.get(list.id), list))
        }
        for (const id of removeIds) lists.delete(id)
        await Promise.all(removeIds.map((id) => items.delete(id)))
        await target.put([...lists.values()].sort(compareCreatedAt), groupId)
      })
    },

    readItems: async (userId, listId) => {
      const items = await read('items', userId, listId)
      return items ? withSortKeys(items.map(normalizeItem)) : null
    },
    writeItems: (userId, listId, items) => write('items', userId, listId, items),
    removeItems: (userId, listId) => write('items', userId, listId, undefined),

    readSuggestions: (userId, groupId) => read('suggestions', userId, groupId),
    writeSuggestions: (userId, groupId, suggestions) =>
      write('suggestions', userId, groupId, suggestions),
    removeSuggestions: (userId, groupId) => write('suggestions', userId, groupId, undefined),

    // Sequence numbers follow the call order of addOutbox: db() is cached,
    // and onOutbox opens the transaction without any extra await before it,
    // so IndexedDB assigns autoIncrement keys in call order. Keep it that way.
    addOutbox(userId, change, queuedAt, hold) {
      const value: StoredChange = plain(hold ? { change, queuedAt, hold } : { change, queuedAt })
      return onOutbox('add outbox', userId, 'readwrite', null, (outbox) => outbox.add(value))
    },
    readOutbox(userId, options) {
      const readAll = async (outbox: OutboxStore<'readonly'>) => {
        // Both answer in key order, so they pair up by index.
        const [keys, values] = await Promise.all([outbox.getAllKeys(), outbox.getAll()])
        return values.map((value, i) => ({ seq: keys[i]!, ...value }))
      }
      return onOutbox('read outbox', userId, 'readonly', null, readAll, options)
    },
    removeOutbox: (userId, seq) =>
      onOutbox('remove outbox', userId, 'readwrite', undefined, (outbox) => outbox.delete(seq)),

    readRecipes: (userId, options) =>
      onRecipeStore(
        'recipes',
        'read recipes',
        userId,
        'readonly',
        null,
        async (target) => (await target.getAll()).map((r) => withImageDefaults(r)),
        options,
      ),
    writeRecipes(userId, put, removeIds) {
      const copies = plain(put)
      return onRecipeStore(
        'recipes',
        'write recipes',
        userId,
        'readwrite',
        undefined,
        async (target) => {
          await Promise.all([
            ...copies.map((recipe) => target.put(recipe)),
            ...removeIds.map((id) => target.delete(id)),
          ])
        },
      )
    },

    readRecipeDrafts: (userId, options) =>
      onRecipeStore(
        'recipeDrafts',
        'read recipe drafts',
        userId,
        'readonly',
        null,
        (target) => target.getAll(),
        options,
      ),
    writeRecipeDraft(userId, draft) {
      const copy = plain(draft)
      return onRecipeStore(
        'recipeDrafts',
        'write recipe draft',
        userId,
        'readwrite',
        undefined,
        async (target) => {
          await target.put(copy)
        },
      )
    },
    removeRecipeDraft: (userId, id) =>
      onRecipeStore(
        'recipeDrafts',
        'remove recipe draft',
        userId,
        'readwrite',
        undefined,
        (target) => target.delete(id),
      ),

    readRecipeTitles: (userId) => read('recipeTitles', userId, TITLES_KEY),
    writeRecipeTitles: (userId, titles) => write('recipeTitles', userId, TITLES_KEY, titles),

    readSavedRecipes: (userId) =>
      onRecipeStore('savedRecipes', 'read saved recipes', userId, 'readonly', null, (target) =>
        target.getAll(),
      ),
    async syncSavedRecipes(userId, wanted, askedTime) {
      const copies = plain(wanted)
      const places = await onRecipeStore<'savedRecipes', SavedPlace[] | null, 'readwrite'>(
        'savedRecipes',
        'sync saved recipes',
        userId,
        'readwrite',
        null,
        async (target) => {
          const stored = new Map((await target.getAll()).map((place) => [place.id, place]))
          const next = reconciled([...stored.values()], copies, askedTime)
          const kept = new Set(next.map(({ id }) => id))
          // Most syncs change nothing: only what differs is written.
          const changed = next.filter((place) => {
            const before = stored.get(place.id)
            return !before || !sameDetails(before, place)
          })
          await Promise.all([
            ...[...stored.keys()].filter((id) => !kept.has(id)).map((id) => target.delete(id)),
            ...changed.map((place) => target.put(place)),
          ])
          return next
        },
      )
      if (places) return places
      // If a full device refuses what is new, the whole transaction is undone,
      // the removals too. A recipe the user may no longer read goes all the
      // same, so once more without writing anything.
      const named = new Set(copies.map(({ id }) => id))
      await removeSaved(userId, (id) => !named.has(id), askedTime)
      return null
    },
    addSavedRecipe(userId, saved) {
      const copy = plain(saved)
      return onRecipeStore(
        'savedRecipes',
        'add saved recipe',
        userId,
        'readwrite',
        undefined,
        async (target) => {
          await target.put(copy)
        },
      )
    },
    renewSavedRecipes(userId, loaded, askedTime) {
      const recipes = plain(loaded)
      return onRecipeStore<'savedRecipes', SavedPlace[] | null, 'readwrite'>(
        'savedRecipes',
        'renew saved recipes',
        userId,
        'readwrite',
        null,
        async (target) => {
          const found = await Promise.all(recipes.map(({ id }) => target.get(id)))
          const before = found.filter((place) => place !== undefined)
          const places = renewed(before, recipes, askedTime)
          await Promise.all(
            places.filter((place) => !before.includes(place)).map((place) => target.put(place)),
          )
          return places
        },
      )
    },
    removeSavedRecipes: (userId, ids, askedTime) =>
      removeSaved(userId, (id) => ids === 'all' || ids.includes(id), askedTime),

    readRecipeImages: (userId, options) =>
      onRecipeStore(
        'recipeImages',
        'read recipe images',
        userId,
        'readonly',
        null,
        (target) => target.getAll(),
        options,
      ),
    updateRecipeImage: (userId, id, change) =>
      onRecipeStore(
        'recipeImages',
        'update recipe image',
        userId,
        'readwrite',
        false,
        async (target) => {
          const next = change(await target.get(id))
          // Not through plain(): JSON has no files. The store keeps these
          // entries out of Vue's reactive proxies.
          await (next ? target.put(next) : target.delete(id))
          return true
        },
      ),

    async clear(userId) {
      if (typeof indexedDB === 'undefined') return
      const run = async (d: DB) => {
        const stores = [...d.objectStoreNames]
        const tx = d.transaction(stores, 'readwrite')
        await inTx(tx, () => Promise.all(stores.map((s) => tx.objectStore(s).clear())))
      }
      try {
        await onAnyVersion(run)
      } catch (err) {
        warn('clear', err)
        if (userId) addPendingWipe(userId)
      }
    },

    onOpenedLate(listener) {
      lateListeners.add(listener)
      return () => lateListeners.delete(listener)
    },
  }
}

export const localData = createLocalData()
