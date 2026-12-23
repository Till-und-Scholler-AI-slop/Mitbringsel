import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore } from 'idb'

import type { RecipeDraft } from '@/services/recipeContent'
import { withImageDefaults } from '@/services/recipeImage'
import type { ImageEntry } from '@/services/recipeImageChange'
import { keyBetween } from '@/services/sortKey'
import type { OutboxChange, OutboxEntry } from '@/services/sync/outbox'
import { compareCreatedAt } from '@/stores/storeHelpers'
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
 * same way the stores merge whole responses. Next to them it keeps the
 * outbox: the item changes not sent yet, in the order they were made. The
 * user's own recipes and their drafts are kept one entry per recipe instead,
 * so saving one recipe does not write all of them again.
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
  // database of a newer app version.
  clear(): Promise<void>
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
export const LOCAL_DATA_DB_VERSION = 7
const ME_KEY = 'me'
// The single key of the groups store: the user has one list of households.
const GROUPS_KEY = 'all'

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

type DataStore = 'groups' | 'lists' | 'items' | 'outbox' | 'suggestions' | RecipeStore
// The stores with one value per recipe.
type RecipeStore = 'recipes' | 'recipeDrafts' | 'recipeImages'

type DB = IDBPDatabase<Schema>
type OutboxStore<Mode extends 'readonly' | 'readwrite'> = IDBPObjectStore<
  Schema,
  ('meta' | 'outbox')[],
  'outbox',
  Mode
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

// `version` is for tests, which open the database like an older app version.
export function createLocalData(
  name = LOCAL_DATA_DB_NAME,
  version = LOCAL_DATA_DB_VERSION,
): LocalData {
  // The open connection, shared by all calls. null after a failure or when
  // the browser closed it, so the next call tries again.
  let opening: Promise<DB> | null = null

  function db(): Promise<DB> {
    if (opening) return opening
    const p = openDB<Schema>(name, version, {
      // Runs for a new database (oldVersion 0) and for one of an older app
      // version. Each step adds what its version brought, so an upgrade
      // keeps the data of the steps before.
      upgrade(database, oldVersion) {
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
      },
      // Another tab wants a newer version (a new app version): close this
      // connection so it can upgrade. The next call opens the new version.
      blocking(_current, _blocked, event) {
        ;(event.target as IDBDatabase).close()
        if (opening === p) opening = null
      },
      terminated() {
        if (opening === p) opening = null
      },
    })
    p.catch(() => {
      if (opening === p) opening = null
    })
    opening = p
    return p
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
      const newer = await openDB<Schema>(name)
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

  // Waits for fn and for the transaction to commit. Both promises get a
  // handler at once, so a failed request does not leave the rejected
  // tx.done unhandled.
  async function inTx<T>(tx: { done: Promise<void> }, fn: () => Promise<T>): Promise<T> {
    const [result] = await Promise.all([fn(), tx.done])
    return result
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

  // Replaces the lists of a household (or removes them for undefined) if
  // userId owns the storage. The items of every list that was stored before
  // and is not in the new state go too, in the same transaction: nothing
  // else would ever remove them, as the app no longer knows the list.
  function writeListsOf(userId: string, groupId: string, lists: List[] | undefined): Promise<void> {
    const copy = lists === undefined ? undefined : plain(lists)
    return safely('write lists', undefined, async (d) => {
      const tx = d.transaction(['meta', 'lists', 'items'], 'readwrite')
      await inTx(tx, async () => {
        const me = await tx.objectStore('meta').get(ME_KEY)
        if (me?.id !== userId) return
        const target = tx.objectStore('lists')
        const kept = new Set((copy ?? []).map((list) => list.id))
        const dropped = ((await target.get(groupId)) ?? []).filter((list) => !kept.has(list.id))
        await Promise.all(dropped.map((list) => tx.objectStore('items').delete(list.id)))
        await (copy === undefined ? target.delete(groupId) : target.put(copy, groupId))
      })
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

  return {
    readMe: (options) =>
      safely('read me', null, async (d) => (await d.get('meta', ME_KEY)) ?? null, options),

    claim(me) {
      const copy = plain(me)
      const run = async (d: DB) => {
        // All stores the database has, also those of a newer app version.
        const stores = [...d.objectStoreNames]
        const tx = d.transaction(stores, 'readwrite')
        await inTx(tx, async () => {
          const meta = tx.objectStore('meta')
          const previous = await meta.get(ME_KEY)
          if (previous && previous.id !== copy.id) {
            await Promise.all(stores.map((s) => tx.objectStore(s).clear()))
          }
          if (d.version <= version) await meta.put(copy, ME_KEY)
        })
      }
      return safely('claim', undefined, run, { anyVersion: true })
    },

    readGroups: (userId) => read('groups', userId, GROUPS_KEY),
    writeGroups: (userId, groups) => write('groups', userId, GROUPS_KEY, groups),

    readLists: (userId, groupId) => read('lists', userId, groupId),
    writeLists: (userId, groupId, lists) => writeListsOf(userId, groupId, lists),
    removeLists: (userId, groupId) => writeListsOf(userId, groupId, undefined),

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

    clear() {
      const run = async (d: DB) => {
        const stores = [...d.objectStoreNames]
        const tx = d.transaction(stores, 'readwrite')
        await inTx(tx, () => Promise.all(stores.map((s) => tx.objectStore(s).clear())))
      }
      return safely('clear', undefined, run, { anyVersion: true })
    },
  }
}

export const localData = createLocalData()
