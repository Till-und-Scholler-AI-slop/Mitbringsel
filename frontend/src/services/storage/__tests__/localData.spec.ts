// Sets the IndexedDB globals (IDBDatabase, IDBTransaction, ...) that idb
// checks against. Each test then swaps in a fresh, empty factory.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import {
  makeGroup,
  makeItem,
  makeList,
  makeMember,
  makeRecipe,
  makeSuggestion,
  makeUser,
  makeNewImage,
} from '@/test/fixtures'
import type { Group, Item, ItemSuggestion, List, MeResponse, Recipe } from '@/types/api'

import { emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { asCopy, type SavedCopy, type WantedCopy } from '@/services/savedRecipes'
import { createOutbox, type Outbox, type OutboxChange } from '@/services/sync/outbox'
import type { ImageEntry } from '@/services/recipeImageChange'
import { readUnsentData } from '@/services/unsentData'

import {
  createLocalData,
  LOCAL_DATA_DB_NAME,
  LOCAL_DATA_DB_VERSION,
  OPEN_TIMEOUT_MS,
  type LocalData,
} from '../localData'
import { addPendingWipe, readPendingWipes } from '../pendingWipes'

const ANNA = '0190a8c4-0000-7000-8000-00000000000a'
const BEN = '0190a8c4-0000-7000-8000-00000000000b'
const GROUP = '0190a8c4-0000-7000-8000-0000000000a1'
const LIST = '0190a8c4-0000-7000-8000-0000000000b1'

function me(id: string): MeResponse {
  return makeUser({
    id,
    email: `${id}@example.com`,
    displayName: id === ANNA ? 'Anna' : 'Ben',
  })
}

function group(name: string): Group {
  return makeGroup({
    id: GROUP,
    name,
    members: [makeMember({ userId: ANNA, displayName: 'Anna', role: 'owner' })],
  })
}

function list(name: string): List {
  return makeList({ id: LIST, groupId: GROUP, name })
}

function item(name: string): Item {
  return makeItem({
    id: '0190a8c4-0000-7000-8000-0000000000c1',
    listId: LIST,
    name,
    quantity: 2,
    unit: 'piece',
    createdBy: ANNA,
    updatedBy: ANNA,
    serverSeq: 3,
  })
}

function suggestion(name: string): ItemSuggestion {
  return makeSuggestion({
    id: '0190a8c4-0000-7000-8000-0000000000d1',
    name,
    quantity: 2,
    unit: 'l',
    useCount: 4,
  })
}

const RECIPE = '0190a8c4-0000-7000-8000-0000000000e1'
const OTHER_RECIPE = '0190a8c4-0000-7000-8000-0000000000e2'

function recipe(id: string, title: string): Recipe {
  return makeRecipe({ id, title, author: { id: ANNA, displayName: 'Anna', avatarUrl: null } })
}

function draft(id: string, title: string): RecipeDraft {
  return {
    id,
    baseSeq: null,
    content: { ...emptyRecipeContent(), title },
    editor: { step: 2 },
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:05:00Z',
  }
}

// Someone else's recipe that Anna saved, as the device keeps it.
function savedCopy(id: string, title: string, overrides: Partial<Recipe> = {}): SavedCopy {
  const author = { id: BEN, displayName: 'Ben', avatarUrl: null }
  return {
    id,
    savedAt: '2026-01-05T10:00:00Z',
    recipe: asCopy(makeRecipe({ id, title, author, ...overrides })),
  }
}

// What the server says about it as long as nothing changed.
function wantedCopy({ id, savedAt, recipe }: SavedCopy): WantedCopy {
  const { serverSeq, author, image, imageSeq } = recipe
  return { id, savedAt, serverSeq, author, image, imageSeq }
}

function imageEntry(id: string): ImageEntry {
  return { id, waiting: makeNewImage(), attempts: [null] }
}

// Recipes and drafts come back in no particular order.
function byId<T extends { id: string }>(values: T[] | null): T[] | null {
  return values && [...values].sort((a, b) => a.id.localeCompare(b.id))
}

let data: LocalData

// Puts items into IndexedDB as they are, the way an older app version
// stored them, bypassing writeItems.
async function storeRawItems(items: unknown[]): Promise<void> {
  const req = indexedDB.open('mitbringsel', LOCAL_DATA_DB_VERSION)
  await new Promise<void>((resolve, reject) => {
    req.onsuccess = () => {
      const tx = req.result.transaction('items', 'readwrite')
      tx.objectStore('items').put(items, LIST)
      tx.oncomplete = () => {
        req.result.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  })
}

beforeEach(() => {
  // A new, empty IndexedDB, so no test sees what another one stored.
  vi.stubGlobal('indexedDB', new IDBFactory())
  localStorage.clear()
  data = createLocalData()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function removal(itemId: string): OutboxChange {
  return { kind: 'remove', itemId }
}

// Stores something in every store for Anna.
async function fillForAnna() {
  await data.claim(me(ANNA))
  await data.writeGroups(ANNA, [group('Home')])
  await data.writeLists(ANNA, GROUP, [list('Weekly')])
  await data.writeItems(ANNA, LIST, [item('Milk')])
  await data.writeSuggestions(ANNA, GROUP, [suggestion('Milk')])
  await data.addOutbox(ANNA, removal('a'), 1000)
  await data.writeRecipes(ANNA, [recipe(RECIPE, 'Pancakes')], [])
  await data.writeRecipeDraft(ANNA, draft(OTHER_RECIPE, 'Soup'))
}

describe('localData', () => {
  it('starts empty', async () => {
    expect(await data.readMe()).toBeNull()
    expect(await data.readGroups(ANNA)).toBeNull()
    expect(await data.readLists(ANNA, GROUP)).toBeNull()
    expect(await data.readItems(ANNA, LIST)).toBeNull()
    expect(await data.readSuggestions(ANNA, GROUP)).toBeNull()
    expect(await data.readOutbox(ANNA)).toBeNull()
    expect(await data.readRecipes(ANNA)).toBeNull()
    expect(await data.readRecipeDrafts(ANNA)).toBeNull()
  })

  it('gives back what it stored for the owner', async () => {
    await fillForAnna()

    expect(await data.readMe()).toEqual(me(ANNA))
    expect(await data.readGroups(ANNA)).toEqual([group('Home')])
    expect(await data.readLists(ANNA, GROUP)).toEqual([list('Weekly')])
    expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
    expect(await data.readSuggestions(ANNA, GROUP)).toEqual([suggestion('Milk')])
    expect(await data.readOutbox(ANNA)).toEqual([
      { seq: expect.any(Number), change: removal('a'), queuedAt: 1000 },
    ])
    expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
    expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
  })

  it('keeps it across connections, like after a reload', async () => {
    await fillForAnna()

    const later = createLocalData()
    expect(await later.readMe()).toEqual(me(ANNA))
    expect(await later.readItems(ANNA, LIST)).toEqual([item('Milk')])
    expect((await later.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
  })

  describe('outbox', () => {
    it('keeps the changes in the order they were added', async () => {
      await data.claim(me(ANNA))
      const first = await data.addOutbox(ANNA, removal('a'), 3000)
      const second = await data.addOutbox(ANNA, removal('b'), 1000)
      const third = await data.addOutbox(ANNA, removal('c'), 2000)

      expect(first).toBeLessThan(second!)
      expect(second).toBeLessThan(third!)
      expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([
        removal('a'),
        removal('b'),
        removal('c'),
      ])
    })

    it('removes one change by its seq', async () => {
      await data.claim(me(ANNA))
      await data.addOutbox(ANNA, removal('a'), 1000)
      const seq = await data.addOutbox(ANNA, removal('b'), 1000)
      await data.addOutbox(ANNA, removal('c'), 1000)

      await data.removeOutbox(ANNA, seq!)

      expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([
        removal('a'),
        removal('c'),
      ])
    })

    it('stores a reactive change as plain data', async () => {
      await data.claim(me(ANNA))
      const change = reactive<OutboxChange>({ kind: 'removeChecked', listId: LIST, itemIds: ['a'] })

      await data.addOutbox(ANNA, change, 1000)

      expect((await data.readOutbox(ANNA))?.[0]?.change).toEqual({
        kind: 'removeChecked',
        listId: LIST,
        itemIds: ['a'],
      })
    })

    it('stores and reads the hold name and omits it when absent', async () => {
      await data.claim(me(ANNA))
      const first = await data.addOutbox(ANNA, removal('a'), 1000, 'mitbringsel-outbox-hold-1')
      const second = await data.addOutbox(ANNA, removal('b'), 2000)

      const entries = await data.readOutbox(ANNA)
      expect(entries).toEqual([
        { seq: first, change: removal('a'), queuedAt: 1000, hold: 'mitbringsel-outbox-hold-1' },
        { seq: second, change: removal('b'), queuedAt: 2000 },
      ])
      expect('hold' in entries![1]!).toBe(false)
    })

    it('adds, reads and removes nothing for a user who is not the owner', async () => {
      await fillForAnna()

      expect(await data.addOutbox(BEN, removal('b'), 1000)).toBeNull()
      expect(await data.readOutbox(BEN)).toBeNull()
      const [entry] = (await data.readOutbox(ANNA))!
      await data.removeOutbox(BEN, entry!.seq)

      expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
    })
  })

  describe('recipes', () => {
    it('stores one entry per recipe: writing some keeps the others', async () => {
      await data.claim(me(ANNA))
      await data.writeRecipes(ANNA, [recipe(RECIPE, 'Pancakes')], [])

      await data.writeRecipes(ANNA, [recipe(OTHER_RECIPE, 'Soup')], [])

      expect(byId(await data.readRecipes(ANNA))).toEqual([
        recipe(RECIPE, 'Pancakes'),
        recipe(OTHER_RECIPE, 'Soup'),
      ])
    })

    it('replaces a recipe with the same ID and removes the named ones in one write', async () => {
      await data.claim(me(ANNA))
      await data.writeRecipes(ANNA, [recipe(RECIPE, 'Pancakes'), recipe(OTHER_RECIPE, 'Soup')], [])

      await data.writeRecipes(ANNA, [recipe(RECIPE, 'Crêpes')], [OTHER_RECIPE, 'unknown'])

      expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Crêpes')])
    })

    it('stores reactive recipes as plain data', async () => {
      await data.claim(me(ANNA))
      const state = reactive({ recipes: [recipe(RECIPE, 'Pancakes')] })

      await data.writeRecipes(ANNA, state.recipes, [])

      expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
    })

    it('reads a recipe stored before there were images as one without', async () => {
      await data.claim(me(ANNA))
      // writeRecipes stores what it gets, so this is the entry of an older app.
      const old: Partial<Recipe> = recipe(RECIPE, 'Pancakes')
      delete old.image
      delete old.imageSeq
      await data.writeRecipes(ANNA, [old as Recipe], [])

      expect(await data.readRecipes(ANNA)).toEqual([{ ...old, image: null, imageSeq: 0 }])
    })

    it('keeps the image of a recipe, and that one was removed', async () => {
      await data.claim(me(ANNA))
      const withImage: Recipe = {
        ...recipe(RECIPE, 'Pancakes'),
        image: { id: 'i1', width: 1600, height: 1067, focusX: 0.25, focusY: 0.75, zoom: 1.5 },
        imageSeq: 9,
      }
      const removed: Recipe = { ...recipe(OTHER_RECIPE, 'Soup'), image: null, imageSeq: 12 }

      await data.writeRecipes(ANNA, [withImage, removed], [])

      expect(byId(await data.readRecipes(ANNA))).toEqual([withImage, removed])
    })

    it('writes, replaces and removes drafts one by one', async () => {
      await data.claim(me(ANNA))
      await data.writeRecipeDraft(ANNA, draft(RECIPE, 'Pancakes'))
      await data.writeRecipeDraft(ANNA, reactive(draft(OTHER_RECIPE, 'Soup')))
      await data.writeRecipeDraft(ANNA, { ...draft(RECIPE, 'Crêpes'), baseSeq: 3 })

      expect(byId(await data.readRecipeDrafts(ANNA))).toEqual([
        { ...draft(RECIPE, 'Crêpes'), baseSeq: 3 },
        draft(OTHER_RECIPE, 'Soup'),
      ])

      await data.removeRecipeDraft(ANNA, RECIPE)

      expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
    })

    it('reads and writes nothing for a user who is not the owner', async () => {
      await fillForAnna()

      expect(await data.readRecipes(BEN)).toBeNull()
      expect(await data.readRecipeDrafts(BEN)).toBeNull()
      await data.writeRecipes(BEN, [recipe(OTHER_RECIPE, 'Ben')], [RECIPE])
      await data.writeRecipeDraft(BEN, draft(RECIPE, 'Ben'))
      await data.removeRecipeDraft(BEN, OTHER_RECIPE)

      expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
      expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
    })
  })

  it('replaces a whole state on write', async () => {
    await fillForAnna()
    await data.writeItems(ANNA, LIST, [item('Bread'), item('Eggs')])

    expect((await data.readItems(ANNA, LIST))?.map((i) => i.name)).toEqual(['Bread', 'Eggs'])
  })

  it('removes the lists of a household, the items of a list, and suggestions of a household', async () => {
    await fillForAnna()
    await data.removeLists(ANNA, GROUP)
    await data.removeItems(ANNA, LIST)
    await data.removeSuggestions(ANNA, GROUP)

    expect(await data.readLists(ANNA, GROUP)).toBeNull()
    expect(await data.readItems(ANNA, LIST)).toBeNull()
    expect(await data.readSuggestions(ANNA, GROUP)).toBeNull()
    expect(await data.readGroups(ANNA)).toEqual([group('Home')])
  })

  it('removes the items of the lists of a household with them', async () => {
    await fillForAnna()
    const other = { ...list('Drugstore'), id: 'other-list' }
    await data.writeLists(ANNA, GROUP, [list('Weekly'), other])
    await data.writeItems(ANNA, 'other-list', [{ ...item('Soap'), listId: 'other-list' }])
    // The items of a list of another household stay.
    await data.writeLists(ANNA, 'other-group', [
      { ...list('Work'), id: 'work', groupId: 'other-group' },
    ])
    await data.writeItems(ANNA, 'work', [{ ...item('Pens'), listId: 'work' }])

    await data.removeLists(ANNA, GROUP)

    expect(await data.readItems(ANNA, LIST)).toBeNull()
    expect(await data.readItems(ANNA, 'other-list')).toBeNull()
    expect((await data.readItems(ANNA, 'work'))?.map((i) => i.name)).toEqual(['Pens'])
  })

  it('removes the items of lists that are no longer among the written lists', async () => {
    await fillForAnna()
    const archived = { ...list('Barbecue'), id: 'archived', archivedAt: '2026-02-01T10:00:00Z' }
    const gone = { ...list('Drugstore'), id: 'gone' }
    await data.writeLists(ANNA, GROUP, [list('Weekly'), archived, gone])
    await data.writeItems(ANNA, 'archived', [{ ...item('Sausage'), listId: 'archived' }])
    await data.writeItems(ANNA, 'gone', [{ ...item('Soap'), listId: 'gone' }])

    await data.writeLists(ANNA, GROUP, [list('Weekly renamed'), archived])

    expect((await data.readItems(ANNA, LIST))?.map((i) => i.name)).toEqual(['Milk'])
    expect((await data.readItems(ANNA, 'archived'))?.map((i) => i.name)).toEqual(['Sausage'])
    expect(await data.readItems(ANNA, 'gone')).toBeNull()
  })

  describe('updateLists', () => {
    const createdAt = (day: number) => `2026-01-0${day}T10:00:00Z`
    const first = { ...list('First'), id: 'first', createdAt: createdAt(1), serverSeq: 5 }
    const third = { ...list('Third'), id: 'third', createdAt: createdAt(3), serverSeq: 5 }

    beforeEach(async () => {
      await data.claim(me(ANNA))
      await data.writeLists(ANNA, GROUP, [first, third])
      await data.writeItems(ANNA, 'first', [{ ...item('Milk'), listId: 'first' }])
      await data.writeItems(ANNA, 'third', [{ ...item('Soap'), listId: 'third' }])
    })

    it('changes and adds lists in their order, and keeps the others with their items', async () => {
      const renamed = { ...third, name: 'Third renamed', serverSeq: 6 }
      const second = { ...list('Second'), id: 'second', createdAt: createdAt(2) }

      await data.updateLists(ANNA, GROUP, reactive([renamed, second]), [])

      expect(await data.readLists(ANNA, GROUP)).toEqual([first, second, renamed])
      expect(await data.readItems(ANNA, 'first')).toHaveLength(1)
      expect(await data.readItems(ANNA, 'third')).toHaveLength(1)
    })

    it('removes a list with its items, and ignores one that is not stored', async () => {
      await data.updateLists(ANNA, GROUP, [], ['third', 'unknown'])

      expect(await data.readLists(ANNA, GROUP)).toEqual([first])
      expect(await data.readItems(ANNA, 'first')).toHaveLength(1)
      expect(await data.readItems(ANNA, 'third')).toBeNull()
    })

    it('keeps the state with the greater serverSeq', async () => {
      await data.updateLists(ANNA, GROUP, [{ ...first, name: 'Older', serverSeq: 4 }], [])

      expect(await data.readLists(ANNA, GROUP)).toEqual([first, third])
    })

    it('stores nothing for a household without stored lists', async () => {
      await data.updateLists(ANNA, 'other-group', [{ ...first, groupId: 'other-group' }], [])

      expect(await data.readLists(ANNA, 'other-group')).toBeNull()
    })

    it('adds to a household that was stored without lists', async () => {
      await data.writeLists(ANNA, 'other-group', [])
      const work = { ...first, id: 'work', groupId: 'other-group' }

      await data.updateLists(ANNA, 'other-group', [work], [])

      expect(await data.readLists(ANNA, 'other-group')).toEqual([work])
    })

    it('changes nothing for a user who is not the owner', async () => {
      await data.updateLists(BEN, GROUP, [{ ...first, name: 'Ben', serverSeq: 9 }], ['third'])

      expect(await data.readLists(ANNA, GROUP)).toEqual([first, third])
      expect(await data.readItems(ANNA, 'third')).toHaveLength(1)
    })
  })

  it('stores reactive state as plain data', async () => {
    await data.claim(me(ANNA))
    const state = reactive({ items: [item('Milk')] })

    await data.writeItems(ANNA, LIST, state.items)

    expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
  })

  describe('owner', () => {
    it('keeps the data when the same user claims again', async () => {
      await fillForAnna()
      const renamed = { ...me(ANNA), displayName: 'Anna B.' }

      await data.claim(renamed)

      expect(await data.readMe()).toEqual(renamed)
      expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
    })

    it('removes everything when another user claims', async () => {
      await fillForAnna()

      await data.claim(me(BEN))

      expect(await data.readMe()).toEqual(me(BEN))
      expect(await data.readGroups(BEN)).toBeNull()
      expect(await data.readLists(BEN, GROUP)).toBeNull()
      expect(await data.readItems(BEN, LIST)).toBeNull()
      expect(await data.readSuggestions(BEN, GROUP)).toBeNull()
      expect(await data.readOutbox(BEN)).toEqual([])
      expect(await data.readRecipes(BEN)).toEqual([])
      expect(await data.readRecipeDrafts(BEN)).toEqual([])

      // Re-claiming as Anna confirms her suggestions were deleted, not just hidden by owner check.
      await data.claim(me(ANNA))
      expect(await data.readSuggestions(ANNA, GROUP)).toBeNull()
      expect(await data.readRecipes(ANNA)).toEqual([])
      expect(await data.readRecipeDrafts(ANNA)).toEqual([])
    })

    it('reads nothing for a user who is not the owner', async () => {
      await fillForAnna()

      expect(await data.readGroups(BEN)).toBeNull()
      expect(await data.readLists(BEN, GROUP)).toBeNull()
      expect(await data.readItems(BEN, LIST)).toBeNull()
      expect(await data.readSuggestions(BEN, GROUP)).toBeNull()
    })

    it('writes nothing for a user who is not the owner', async () => {
      // A load of Anna that finishes after Ben signed in.
      await fillForAnna()
      await data.claim(me(BEN))

      await data.writeGroups(ANNA, [group('Home')])
      await data.writeItems(ANNA, LIST, [item('Milk')])
      await data.removeLists(ANNA, GROUP)

      expect(await data.readGroups(BEN)).toBeNull()
      expect(await data.readItems(BEN, LIST)).toBeNull()
    })

    it('writes nothing before anyone claimed', async () => {
      await data.writeGroups(ANNA, [group('Home')])
      await data.claim(me(ANNA))

      expect(await data.readGroups(ANNA)).toBeNull()
    })
  })

  it('clear removes everything, the owner too', async () => {
    await fillForAnna()

    await data.clear()

    expect(await data.readMe()).toBeNull()
    await data.claim(me(ANNA))
    expect(await data.readGroups(ANNA)).toBeNull()
    expect(await data.readLists(ANNA, GROUP)).toBeNull()
    expect(await data.readItems(ANNA, LIST)).toBeNull()
    expect(await data.readSuggestions(ANNA, GROUP)).toBeNull()
    expect(await data.readOutbox(ANNA)).toEqual([])
    expect(await data.readRecipes(ANNA)).toEqual([])
    expect(await data.readRecipeDrafts(ANNA)).toEqual([])
  })

  it('fills updatedBy and updatedAt for items stored by older app versions', async () => {
    await data.claim(me(ANNA))
    const legacy = {
      id: '0190a8c4-0000-7000-8000-0000000000c1',
      listId: LIST,
      name: 'Milk',
      quantity: 2,
      unit: 'piece',
      note: null,
      checked: false,
      checkedBy: null,
      checkedAt: null,
      createdBy: ANNA,
      createdAt: '2026-01-01T10:00:00Z',
      serverSeq: 3,
      clocks: { name: 'c', quantity: 'c', unit: 'c', note: 'c', checked: 'c' },
    }
    const deletedUpdater: Item = {
      ...item('Bread'),
      id: '0190a8c4-0000-7000-8000-0000000000c2',
      createdBy: ANNA,
      updatedBy: null,
      updatedAt: '2026-01-02T10:00:00Z',
    }
    await storeRawItems([legacy, deletedUpdater])

    expect(await data.readItems(ANNA, LIST)).toEqual([
      // Without a key too: it gets the next one after the keyed item.
      { ...legacy, updatedBy: ANNA, updatedAt: '2026-01-01T10:00:00Z', sortKey: 'a1' },
      deletedUpdater,
    ])
  })

  it('gives items stored without sortKey keys in their old order', async () => {
    await data.claim(me(ANNA))
    // Stored by an app version before ADR 0014: no sortKey, and not in
    // creation order. The keys follow (createdAt, id), like the migration.
    const unkeyed = (id: string, createdAt: string) => {
      const stored: Partial<Item> = { ...item(id), id, createdAt }
      delete stored.sortKey
      return stored
    }
    await storeRawItems([
      unkeyed('c3', '2026-01-01T12:00:00Z'),
      unkeyed('c2', '2026-01-01T10:00:00.5Z'),
      unkeyed('c1', '2026-01-01T10:00:00Z'),
      unkeyed('c0', '2026-01-01T12:00:00Z'),
    ])

    const items = await data.readItems(ANNA, LIST)

    expect(Object.fromEntries(items!.map((i) => [i.id, i.sortKey]))).toEqual({
      c1: 'a0',
      c2: 'a1',
      c0: 'a2',
      c3: 'a3',
    })
  })

  it('reads an item stored without a listId clock unchanged', async () => {
    // Items from before moving existed have no clocks.listId (ADR 0008); it
    // is optional in ItemClocks, so they load as they are.
    await data.claim(me(ANNA))
    const legacy = item('Milk')
    expect(legacy.clocks.listId).toBeUndefined()
    await data.writeItems(ANNA, LIST, [legacy])

    expect(await data.readItems(ANNA, LIST)).toEqual([legacy])
  })

  it('upgrades a database of version 1 and keeps its data', async () => {
    // What the app before the outbox stored.
    const old = indexedDB.open('mitbringsel', 1)
    old.onupgradeneeded = () => {
      for (const store of ['meta', 'groups', 'lists', 'items']) old.result.createObjectStore(store)
      const tx = old.transaction!
      tx.objectStore('meta').put(me(ANNA), 'me')
      tx.objectStore('items').put([item('Milk')], LIST)
    }
    await new Promise<void>((resolve, reject) => {
      old.onsuccess = () => {
        old.result.close()
        resolve()
      }
      old.onerror = () => reject(old.error)
    })

    expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
    expect(await data.readOutbox(ANNA)).toEqual([])
    await data.addOutbox(ANNA, removal('a'), 1000)
    expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
  })

  it('upgrades a database of version 2 to version 3 and keeps its data', async () => {
    const old = indexedDB.open('mitbringsel', 2)
    old.onupgradeneeded = () => {
      for (const store of ['meta', 'groups', 'lists', 'items']) old.result.createObjectStore(store)
      old.result.createObjectStore('outbox', { autoIncrement: true })
      const tx = old.transaction!
      tx.objectStore('meta').put(me(ANNA), 'me')
      tx.objectStore('groups').put([group('Home')], 'all')
      tx.objectStore('lists').put([list('Weekly')], GROUP)
      tx.objectStore('items').put([item('Milk')], LIST)
      tx.objectStore('outbox').add({ change: removal('a'), queuedAt: 1000 })
    }
    await new Promise<void>((resolve, reject) => {
      old.onsuccess = () => {
        old.result.close()
        resolve()
      }
      old.onerror = () => reject(old.error)
    })

    expect(await data.readGroups(ANNA)).toEqual([group('Home')])
    expect(await data.readLists(ANNA, GROUP)).toEqual([list('Weekly')])
    expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
    expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
    expect(await data.readSuggestions(ANNA, GROUP)).toBeNull()

    await data.writeSuggestions(ANNA, GROUP, [suggestion('Milk')])
    expect(await data.readSuggestions(ANNA, GROUP)).toEqual([suggestion('Milk')])
  })

  it('upgrades a database of version 3 to version 4 and keeps its data', async () => {
    const old = indexedDB.open('mitbringsel', 3)
    old.onupgradeneeded = () => {
      for (const store of ['meta', 'groups', 'lists', 'items', 'suggestions']) {
        old.result.createObjectStore(store)
      }
      old.result.createObjectStore('outbox', { autoIncrement: true })
      const tx = old.transaction!
      tx.objectStore('meta').put(me(ANNA), 'me')
      tx.objectStore('groups').put([group('Home')], 'all')
      tx.objectStore('lists').put([list('Weekly')], GROUP)
      tx.objectStore('items').put([item('Milk')], LIST)
      tx.objectStore('suggestions').put([suggestion('Milk')], GROUP)
      tx.objectStore('outbox').add({ change: removal('a'), queuedAt: 1000 })
    }
    await new Promise<void>((resolve, reject) => {
      old.onsuccess = () => {
        old.result.close()
        resolve()
      }
      old.onerror = () => reject(old.error)
    })

    expect(await data.readGroups(ANNA)).toEqual([group('Home')])
    expect(await data.readLists(ANNA, GROUP)).toEqual([list('Weekly')])
    expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
    expect(await data.readSuggestions(ANNA, GROUP)).toEqual([suggestion('Milk')])
    expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
    expect(await data.readRecipes(ANNA)).toEqual([])
    expect(await data.readRecipeDrafts(ANNA)).toEqual([])

    await data.writeRecipes(ANNA, [recipe(RECIPE, 'Pancakes')], [])
    await data.writeRecipeDraft(ANNA, draft(OTHER_RECIPE, 'Soup'))
    expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
    expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
  })

  it('upgrades a database of version 6 and keeps its drafts', async () => {
    const old = createLocalData(LOCAL_DATA_DB_NAME, 6)
    await old.claim(me(ANNA))
    await old.writeRecipeDraft(ANNA, draft(OTHER_RECIPE, 'Soup'))

    expect(await data.readRecipeImages(ANNA)).toEqual([])
    expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
    await data.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))
    expect(await data.readRecipeImages(ANNA)).toEqual([imageEntry(RECIPE)])
  })

  it('upgrades a database of version 8 and keeps its data', async () => {
    const current = data
    data = createLocalData(LOCAL_DATA_DB_NAME, 8)
    await fillForAnna()
    await data.writeRecipeTitles(ANNA, [{ id: OTHER_RECIPE, title: 'Lasagne' }])
    await data.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))
    data = current

    expect(await data.readSavedRecipes(ANNA)).toEqual([])
    expect(await data.readMe()).toEqual(me(ANNA))
    expect(await data.readGroups(ANNA)).toEqual([group('Home')])
    expect(await data.readLists(ANNA, GROUP)).toEqual([list('Weekly')])
    expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
    expect(await data.readSuggestions(ANNA, GROUP)).toEqual([suggestion('Milk')])
    expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
    expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
    expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
    expect(await data.readRecipeTitles(ANNA)).toEqual([{ id: OTHER_RECIPE, title: 'Lasagne' }])
    expect(await data.readRecipeImages(ANNA)).toEqual([imageEntry(RECIPE)])

    const lasagne = savedCopy(OTHER_RECIPE, 'Lasagne')
    await data.addSavedRecipe(ANNA, lasagne)
    expect(await data.readSavedRecipes(ANNA)).toEqual([lasagne])
  })

  describe('saved recipes', () => {
    const lasagne = savedCopy(RECIPE, 'Lasagne')
    const quiche = savedCopy(OTHER_RECIPE, 'Quiche')
    const ASKED = Date.UTC(2026, 0, 7)
    const place = ({ id, savedAt }: SavedCopy) => ({ id, savedAt, asOf: ASKED, recipe: null })
    const loadedAt = (saved: SavedCopy, asOf = ASKED) => ({ ...saved, asOf })

    beforeEach(() => data.claim(me(ANNA)))

    it('makes places for new ones, stores what is loaded for them, and removes the others', async () => {
      const wanted = [wantedCopy(lasagne), wantedCopy(quiche)]
      const places = [place(lasagne), place(quiche)]
      expect(await data.syncSavedRecipes(ANNA, wanted, ASKED)).toEqual(places)
      expect(await data.readSavedRecipes(ANNA)).toEqual(places)

      const loaded = [lasagne.recipe, quiche.recipe]
      expect(await data.renewSavedRecipes(ANNA, loaded, ASKED)).toEqual([
        loadedAt(lasagne),
        loadedAt(quiche),
      ])
      expect(byId(await data.readSavedRecipes(ANNA))).toEqual([loadedAt(lasagne), loadedAt(quiche)])

      expect(await data.syncSavedRecipes(ANNA, [wantedCopy(quiche)], ASKED)).toEqual([
        loadedAt(quiche),
      ])
      expect(await data.readSavedRecipes(ANNA)).toEqual([loadedAt(quiche)])
    })

    it('takes over author, image and time without the text', async () => {
      await data.addSavedRecipe(ANNA, lasagne)
      const changed: WantedCopy = {
        ...wantedCopy(lasagne),
        savedAt: '2026-01-06T10:00:00Z',
        serverSeq: lasagne.recipe.serverSeq + 1,
        author: { id: BEN, displayName: 'Benno', avatarUrl: 'https://example.com/b.png' },
        image: { id: 'i1', width: 4, height: 3, focusX: 0.5, focusY: 0.5, zoom: 1 },
        imageSeq: 7,
      }

      await data.syncSavedRecipes(ANNA, [changed], ASKED)

      const { savedAt, author, image, imageSeq } = changed
      // Still the old text and its number, until the new one is loaded.
      expect(await data.readSavedRecipes(ANNA)).toEqual([
        { id: RECIPE, savedAt, recipe: { ...lasagne.recipe, author, image, imageSeq } },
      ])
    })

    it('does not store a late answer for a recipe another tab removed', async () => {
      const otherTab = createLocalData()
      await data.syncSavedRecipes(ANNA, [wantedCopy(lasagne), wantedCopy(quiche)], ASKED)
      await otherTab.removeSavedRecipes(ANNA, [RECIPE])

      expect(await data.renewSavedRecipes(ANNA, [lasagne.recipe, quiche.recipe], ASKED)).toEqual([
        loadedAt(quiche),
      ])
      expect(await otherTab.readSavedRecipes(ANNA)).toEqual([loadedAt(quiche)])

      await otherTab.removeSavedRecipes(ANNA, 'all')
      expect(await data.renewSavedRecipes(ANNA, [quiche.recipe], ASKED)).toEqual([])
      expect(await otherTab.readSavedRecipes(ANNA)).toEqual([])
    })

    it('decides by what another tab stored, not by what this one knew', async () => {
      const otherTab = createLocalData()
      expect(await data.syncSavedRecipes(ANNA, [], ASKED)).toEqual([])
      await otherTab.addSavedRecipe(ANNA, lasagne)

      const wanted = [wantedCopy(lasagne)]
      expect(await data.syncSavedRecipes(ANNA, wanted, ASKED)).toEqual([lasagne])
      expect(await data.syncSavedRecipes(ANNA, [], ASKED)).toEqual([])
      expect(await otherTab.readSavedRecipes(ANNA)).toEqual([])
    })

    it("stays out of the user's own recipes, in both directions", async () => {
      const own = recipe(RECIPE, 'Pancakes')
      await data.writeRecipes(ANNA, [own], [])
      await data.addSavedRecipe(ANNA, quiche)

      expect(await data.readRecipes(ANNA)).toEqual([own])
      await data.writeRecipes(ANNA, [], [OTHER_RECIPE])
      expect(await data.readSavedRecipes(ANNA)).toEqual([quiche])
      await data.removeSavedRecipes(ANNA, 'all')
      expect(await data.readRecipes(ANNA)).toEqual([own])
    })

    it('neither shows nor changes those of another user', async () => {
      await data.addSavedRecipe(ANNA, lasagne)

      expect(await data.readSavedRecipes(BEN)).toBeNull()
      expect(await data.syncSavedRecipes(BEN, [], ASKED)).toBeNull()
      expect(
        await data.renewSavedRecipes(BEN, [{ ...lasagne.recipe, title: 'X' }], ASKED),
      ).toBeNull()
      await data.addSavedRecipe(BEN, quiche)
      await data.removeSavedRecipes(BEN, 'all')

      expect(await data.readSavedRecipes(ANNA)).toEqual([lasagne])
    })

    it('are gone when another user signs in, and after signing out', async () => {
      await data.addSavedRecipe(ANNA, lasagne)
      await data.claim(me(BEN))
      expect(await data.readSavedRecipes(BEN)).toEqual([])

      await data.addSavedRecipe(BEN, lasagne)
      await data.clear()
      await data.claim(me(BEN))
      expect(await data.readSavedRecipes(BEN)).toEqual([])
    })

    it('stores reactive recipes as plain data', async () => {
      const state = reactive({ copy: lasagne, wanted: [wantedCopy(lasagne)] })
      await data.addSavedRecipe(ANNA, state.copy)
      await data.syncSavedRecipes(ANNA, state.wanted, ASKED)
      await data.renewSavedRecipes(ANNA, [state.copy.recipe], ASKED)

      expect(await data.readSavedRecipes(ANNA)).toEqual([loadedAt(lasagne)])
    })

    describe('on a full device', () => {
      // Writing fails when the transaction ends, so all of it is undone.
      function fill() {
        const put = IDBObjectStore.prototype.put
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
          this: IDBObjectStore,
          ...args: Parameters<typeof put>
        ) {
          const request = put.apply(this, args)
          request.addEventListener('success', () => this.transaction.abort())
          return request
        })
        vi.spyOn(console, 'warn').mockImplementation(() => {})
      }

      it.each([
        ['a new recipe', [wantedCopy(quiche), wantedCopy(savedCopy('r3', 'Soup'))]],
        ['a new name', [{ ...wantedCopy(quiche), savedAt: '2026-01-06T10:00:00Z' }]],
      ])('removes the others all the same: %s does not fit', async (_, wanted) => {
        await data.addSavedRecipe(ANNA, lasagne)
        await data.addSavedRecipe(ANNA, quiche)
        fill()

        expect(await data.syncSavedRecipes(ANNA, wanted, ASKED)).toBeNull()
        expect(await data.readSavedRecipes(ANNA)).toEqual([quiche])
      })

      it('keeps what is newer than the question, and what another user has', async () => {
        const newer = loadedAt(lasagne, ASKED + 1)
        await data.addSavedRecipe(ANNA, newer)
        fill()

        expect(await data.syncSavedRecipes(ANNA, [wantedCopy(quiche)], ASKED)).toBeNull()
        expect(await data.syncSavedRecipes(BEN, [wantedCopy(quiche)], ASKED + 2)).toBeNull()
        expect(await data.readSavedRecipes(ANNA)).toEqual([newer])
      })
    })

    it('an older answer neither removes nor replaces what is newer', async () => {
      const newer = loadedAt(lasagne, ASKED + 1)
      await data.addSavedRecipe(ANNA, newer)
      const old = { ...lasagne.recipe, title: 'Old' }

      expect(await data.syncSavedRecipes(ANNA, [], ASKED)).toEqual([newer])
      expect(await data.renewSavedRecipes(ANNA, [old], ASKED)).toEqual([newer])
      await data.removeSavedRecipes(ANNA, [RECIPE], ASKED)
      expect(await data.readSavedRecipes(ANNA)).toEqual([newer])

      // The user does not ask the server: it goes, whatever its time.
      await data.removeSavedRecipes(ANNA, [RECIPE])
      expect(await data.readSavedRecipes(ANNA)).toEqual([])
    })

    it('leaves version 8 as it was if the upgrade is aborted, and tries again', async () => {
      vi.stubGlobal('indexedDB', new IDBFactory())
      const old = createLocalData(LOCAL_DATA_DB_NAME, 8)
      data = old
      await fillForAnna()
      data = createLocalData()
      const create = IDBDatabase.prototype.createObjectStore
      const broken = vi
        .spyOn(IDBDatabase.prototype, 'createObjectStore')
        .mockImplementation(function (this: IDBDatabase, ...args: Parameters<typeof create>) {
          if (args[0] === 'savedRecipes') throw new DOMException('full', 'QuotaExceededError')
          return create.apply(this, args)
        })
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(await data.readSavedRecipes(ANNA)).toBeNull()
      expect(await old.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
      expect((await old.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])

      broken.mockRestore()
      expect(await data.readSavedRecipes(ANNA)).toEqual([])
      expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
      expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
    })

    it.each<[string, (app: LocalData) => Promise<void>]>([
      ['the user signs out', (app) => app.clear()],
      ['another user signs in', (app) => app.claim(me(BEN))],
    ])('go in an app that is still on version 8: %s', async (_, happens) => {
      await data.addSavedRecipe(ANNA, lasagne)
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      await happens(createLocalData(LOCAL_DATA_DB_NAME, 8))
      await data.claim(me(ANNA))
      expect(await data.readSavedRecipes(ANNA)).toEqual([])
    })
  })

  describe('recipe images', () => {
    beforeEach(() => data.claim(me(ANNA)))

    it('keeps the files of a photo, byte by byte', async () => {
      await data.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))

      const [entry] = (await data.readRecipeImages(ANNA)) ?? []
      expect(entry?.waiting).toEqual(makeNewImage())
      const waiting = entry?.waiting
      if (waiting?.kind !== 'new') throw new Error('no new image')
      expect([...new Uint8Array(waiting.large)]).toEqual([1, 2, 3])
    })

    it('gives the change what is stored now, also by another tab, and removes with undefined', async () => {
      const otherTab = createLocalData()
      await otherTab.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))
      const change = vi.fn<(entry: ImageEntry | undefined) => undefined>()

      expect(await data.updateRecipeImage(ANNA, RECIPE, change)).toBe(true)

      expect(change).toHaveBeenCalledWith(imageEntry(RECIPE))
      expect(await otherTab.readRecipeImages(ANNA)).toEqual([])
    })

    it('neither shows nor changes the images of another user, who removes them', async () => {
      await data.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))

      expect(await data.readRecipeImages(BEN)).toBeNull()
      expect(await data.updateRecipeImage(BEN, RECIPE, () => undefined)).toBe(false)
      expect(await data.readRecipeImages(ANNA)).toHaveLength(1)

      await data.claim(me(BEN))
      expect(await data.readRecipeImages(BEN)).toEqual([])
    })

    it('are gone after signing out', async () => {
      await data.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))
      await data.clear()
      await data.claim(me(ANNA))
      expect(await data.readRecipeImages(ANNA)).toEqual([])
    })
  })

  // The version of the old tab, and the change that is new after it.
  describe.each<[string, number, OutboxChange]>([
    [
      'recipe batches',
      4,
      {
        kind: 'addBatch',
        listId: LIST,
        recipeTitle: 'Lasagne',
        batch: {
          recipeId: RECIPE,
          clock: '0000019a2b3c4d5e-0000-3f2a9c',
          creates: [{ id: '0190a8c4-0000-7000-8000-0000000000c9', name: 'Eggs' }],
          updates: [],
        },
      },
    ],
    [
      'categories',
      5,
      {
        kind: 'setCategory',
        groupId: GROUP,
        request: { name: 'Eggs', category: null, clock: '0000019a2b3c4d5e-0000-3f2a9c' },
      },
    ],
  ])('next to a tab of the app version before %s', (_name, oldVersion, change) => {
    let oldTab: LocalData

    // The old tab was open first and stored something of every kind.
    beforeEach(async () => {
      oldTab = createLocalData(LOCAL_DATA_DB_NAME, oldVersion)
      const current = data
      data = oldTab
      await fillForAnna()
      data = current
    })

    it('upgrades its database and keeps all data', async () => {
      expect(await data.readMe()).toEqual(me(ANNA))
      expect(await data.readGroups(ANNA)).toEqual([group('Home')])
      expect(await data.readLists(ANNA, GROUP)).toEqual([list('Weekly')])
      expect(await data.readItems(ANNA, LIST)).toEqual([item('Milk')])
      expect(await data.readSuggestions(ANNA, GROUP)).toEqual([suggestion('Milk')])
      expect(await data.readRecipes(ANNA)).toEqual([recipe(RECIPE, 'Pancakes')])
      expect(await data.readRecipeDrafts(ANNA)).toEqual([draft(OTHER_RECIPE, 'Soup')])
      expect(await data.readOutbox(ANNA)).toEqual([
        { seq: 1, change: removal('a'), queuedAt: 1000 },
      ])
    })

    // The outbox of an old tab drops what it does not know, so the only
    // protection is that it never sees the entry.
    it('keeps the new change out of its reach, and it sends its own changes from memory', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await data.addOutbox(ANNA, change, 2000)

      const remove = vi.fn(async () => {})
      const addBatch = vi.fn(async () => ({ items: [], deleted: [] }))
      const setCategory = vi.fn()
      const outbox = createOutbox({
        storage: oldTab,
        items: { create: vi.fn(), update: vi.fn(), removeChecked: vi.fn(), remove, addBatch },
        suggestions: { setCategory },
        userId: () => ANNA,
        locks: (_name, fn) => fn(),
      })
      await outbox.enqueue(removal('b'))
      await vi.waitFor(async () => expect(await outbox.entries()).toEqual([]))
      outbox.stop()

      expect(remove.mock.calls).toEqual([['b']])
      expect(addBatch).not.toHaveBeenCalled()
      expect(setCategory).not.toHaveBeenCalled()
      await oldTab.removeOutbox(ANNA, 2)
      expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a'), change])
    })
  })

  it('closes its connection when a newer version waits, and opens again', async () => {
    await fillForAnna()

    // Another tab with a newer app opens the next version. It only gets
    // through if this connection closes.
    const newer = indexedDB.open('mitbringsel', LOCAL_DATA_DB_VERSION + 1)
    await new Promise<void>((resolve, reject) => {
      newer.onsuccess = () => {
        newer.result.close()
        resolve()
      }
      newer.onerror = () => reject(newer.error)
    })

    // The next call opens a new connection instead of using the closed one.
    // Our version is older than the database now, so this fails and warns.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await data.readMe()).toBeNull()
    expect(warn).toHaveBeenCalledWith('local data: read me failed', expect.anything())
  })

  // An old tab next to a new one, or the app after a rollback (#483).
  describe('when a newer app version has upgraded the database', () => {
    const NEWER_VERSION = LOCAL_DATA_DB_VERSION + 1
    let newerTab: IDBDatabase

    // The newer tab brings a store this version does not know. It keeps its
    // connection open and does not close it for anyone.
    beforeEach(async () => {
      await fillForAnna()
      await data.updateRecipeImage(ANNA, RECIPE, () => imageEntry(RECIPE))
      await data.writeRecipeTitles(ANNA, [{ id: OTHER_RECIPE, title: 'Soup' }])
      await data.addSavedRecipe(ANNA, savedCopy(OTHER_RECIPE, 'Soup'))
      const req = indexedDB.open(LOCAL_DATA_DB_NAME, NEWER_VERSION)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('future').put('secret', 'key')
      }
      newerTab = await new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => newerTab.close())

    // The names of the stores that hold anything, read by the newer tab.
    async function filledStores(): Promise<string[]> {
      const names = [...newerTab.objectStoreNames]
      const tx = newerTab.transaction(names)
      const counts = await Promise.all(
        names.map(
          (name) =>
            new Promise<number>((resolve, reject) => {
              const req = tx.objectStore(name).count()
              req.onsuccess = () => resolve(req.result)
              req.onerror = () => reject(req.error)
            }),
        ),
      )
      return names.filter((_name, i) => counts[i]! > 0)
    }

    it('clear removes everything, also from stores it does not know', async () => {
      await data.clear()

      expect(await filledStores()).toEqual([])
      // Emptied, not deleted: the newer tab goes on with its connection.
      expect(newerTab.version).toBe(NEWER_VERSION)
    })

    it('counts the unsent changes and drafts that signing out would delete', async () => {
      expect(await readUnsentData(data, ANNA)).toEqual({
        pending: 1,
        drafts: 1,
        images: 1,
        recipes: [],
      })
      expect(await readUnsentData(data, BEN)).toEqual({
        pending: 0,
        drafts: 0,
        images: 0,
        recipes: [],
      })
    })

    it('removes everything when another user claims, and does not become theirs', async () => {
      await data.claim(me(BEN))

      expect(await filledStores()).toEqual([])
    })

    it('keeps everything while nobody else signs in, and stays out of reach', async () => {
      const before = await filledStores()

      await data.claim(me(ANNA))
      await data.writeGroups(ANNA, [])
      await data.removeOutbox(ANNA, 1)

      expect(await data.readMe()).toBeNull()
      expect(await data.readOutbox(ANNA)).toBeNull()
      expect(before).toHaveLength(newerTab.objectStoreNames.length)
      expect(await filledStores()).toEqual(before)
    })
  })

  // An old tab that does not close its connection (#489).
  describe('while another tab blocks the upgrade', () => {
    let blockingTab: IDBDatabase
    let outboxes: Outbox[]

    // Anna's data, stored by an older app version.
    beforeEach(async () => {
      outboxes = []
      const oldTab = createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION - 1)
      const current = data
      data = oldTab
      await fillForAnna()
      data = current
      const req = indexedDB.open(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION - 1)
      blockingTab = await new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      for (const outbox of outboxes) outbox.stop()
      blockingTab.close()
    })

    // The second tab that waits hears nothing from the browser, see below.
    const createWaitingTab = () => createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION, 10)

    // Lets the upgrade through and waits until these tabs know.
    async function unblock(...tabs: LocalData[]) {
      const opened = tabs.map(
        (tab) =>
          new Promise<void>((resolve) => {
            const stop = tab.onOpenedLate(() => {
              stop()
              resolve()
            })
          }),
      )
      blockingTab.close()
      await Promise.all(opened)
    }

    // An outbox of Anna that cannot reach the server while `offline`.
    function openOutbox(storage: LocalData) {
      const network = { offline: true }
      const sent: string[] = []
      const send = (name: string) => {
        if (network.offline) throw new ApiError(ERROR_CODE_NETWORK)
        sent.push(name)
      }
      const outbox = createOutbox({
        storage,
        items: {
          create: async (_listId, request) => {
            send(`create ${request.id}`)
            return item(request.name)
          },
          update: async (itemId) => {
            send(`update ${itemId}`)
            return item('Milk')
          },
          remove: async (itemId) => send(`remove ${itemId}`),
          removeChecked: vi.fn(),
          addBatch: vi.fn(),
        },
        userId: () => ANNA,
        locks: (_name, fn) => fn(),
        // The time of the change that fillForAnna() stored.
        now: () => 1000,
      })
      outboxes.push(outbox)
      return { outbox, network, sent }
    }

    const creation = (id: string): OutboxChange => ({
      kind: 'create',
      listId: LIST,
      item: { id, name: id },
    })
    const edit = (itemId: string): OutboxChange => ({
      kind: 'update',
      itemId,
      change: { quantity: 3, clock: '0000019a2b3c4d5e-0000-3f2a9c' },
    })

    it('goes on without the stored data, and has it once the other tab is gone', async () => {
      expect(await data.readMe()).toBeNull()
      await data.claim(me(ANNA))
      await data.writeGroups(ANNA, [group('Lost')])
      expect(await data.addOutbox(ANNA, removal('b'), 2000)).toBeNull()
      expect(await data.readOutbox(ANNA)).toBeNull()

      await unblock(data)

      expect(await data.readMe()).toEqual(me(ANNA))
      expect(await data.readGroups(ANNA)).toEqual([group('Home')])
      expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
    })

    it('gives up at once if the browser says that it is blocked', async () => {
      // Nobody moves this clock: the time limit never ends.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      expect(await data.readMe()).toBeNull()
    })

    // A frozen tab does not answer at all: then the browser tells nobody
    // that the upgrade is blocked.
    it('gives up after a while if the browser does not say that it is blocked', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const open = indexedDB.open.bind(indexedDB)
      vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
        const req = open(...args)
        req.addEventListener('blocked', (event) => event.stopImmediatePropagation())
        return req
      })
      const settled = vi.fn()
      const first = data.readMe().then(settled)
      const second = data.readOutbox(ANNA).then(settled)

      await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 1)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await Promise.all([first, second])

      expect(settled.mock.calls).toEqual([[null], [null]])
      // Nobody waits a second time.
      expect(await data.readMe()).toBeNull()
    })

    it('does not tell of a late opening if nobody had to give up', async () => {
      blockingTab.close()
      const listener = vi.fn()
      data.onOpenedLate(listener)

      expect(await data.readMe()).toEqual(me(ANNA))
      await data.claim(me(BEN))

      expect(listener).not.toHaveBeenCalled()
    })

    it('tells once more after the first claim of the late database', async () => {
      await data.readMe()
      await unblock(data)
      const listener = vi.fn()
      data.onOpenedLate(listener)

      await data.claim(me(BEN))
      expect(listener).toHaveBeenCalledTimes(1)
      await data.claim(me(ANNA))
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('tells each waiting tab of the new owner, also if another one claimed first', async () => {
      const otherTab = createWaitingTab()
      await data.readMe()
      await otherTab.readMe()
      await unblock(data, otherTab)
      const stored: Promise<number | null>[] = []
      data.onOpenedLate(() => stored.push(data.addOutbox(BEN, removal('one'), 2000)))
      otherTab.onOpenedLate(() => stored.push(otherTab.addOutbox(BEN, removal('two'), 2000)))

      await data.claim(me(BEN))
      await otherTab.claim(me(BEN))
      await Promise.all(stored)

      expect((await data.readOutbox(BEN))?.map((e) => e.change)).toEqual([
        removal('one'),
        removal('two'),
      ])
    })

    it('sends changes made meanwhile, and stores what is left in order', async () => {
      const { outbox, network, sent } = openOutbox(data)
      network.offline = false
      await outbox.enqueue(creation('early'))
      await vi.waitFor(() => expect(sent).toEqual(['create early']))
      network.offline = true
      await outbox.enqueue(creation('milk'))
      await outbox.enqueue(edit('milk'))

      await unblock(data)
      await vi.waitFor(async () => expect(await data.readOutbox(ANNA)).toHaveLength(3))
      await outbox.enqueue(removal('milk'))

      // Behind what was stored before, each once, also for the next tab.
      expect((await createLocalData().readOutbox(ANNA))?.map((e) => e.change)).toEqual([
        removal('a'),
        creation('milk'),
        edit('milk'),
        removal('milk'),
      ])
      network.offline = false
      outbox.trigger()
      await vi.waitFor(async () => expect(await outbox.entries()).toEqual([]))
      expect(sent).toEqual([
        'create early',
        'remove a',
        'create milk',
        'update milk',
        'remove milk',
      ])
    })

    it('stores the changes of two waiting tabs, each in its order', async () => {
      const otherTab = createWaitingTab()
      const one = openOutbox(data)
      const two = openOutbox(otherTab)
      await one.outbox.enqueue(creation('milk'))
      await two.outbox.enqueue(creation('eggs'))
      await one.outbox.enqueue(edit('milk'))
      await two.outbox.enqueue(edit('eggs'))

      await unblock(data, otherTab)
      await vi.waitFor(async () => expect(await data.readOutbox(ANNA)).toHaveLength(5))

      const changes = (await data.readOutbox(ANNA))!.map((e) => e.change)
      const of = (id: string) => changes.filter((c) => JSON.stringify(c).includes(id))
      expect(changes[0]).toEqual(removal('a'))
      expect(of('milk')).toEqual([creation('milk'), edit('milk')])
      expect(of('eggs')).toEqual([creation('eggs'), edit('eggs')])
    })

    it('does not hold up signing out, and removes the data once it can', async () => {
      expect(await readUnsentData(data, ANNA)).toEqual({
        pending: 0,
        drafts: 0,
        images: 0,
        recipes: [],
      })
      await data.clear(ANNA)
      expect(readPendingWipes()).toEqual([ANNA])

      await unblock(data)

      expect(await data.readMe()).toBeNull()
      // Anna signs in again: nothing from before comes back.
      await data.claim(me(ANNA))
      expect(await data.readOutbox(ANNA)).toEqual([])
      expect(await data.readRecipeDrafts(ANNA)).toEqual([])
      expect(await data.readGroups(ANNA)).toBeNull()
      expect(readPendingWipes()).toEqual([])
    })

    it('removes the data of everyone who signed out, whoever came last', async () => {
      await data.clear(ANNA)
      await data.claim(me(BEN))
      await data.clear(BEN)

      await unblock(data)

      expect(await data.readMe()).toBeNull()
      expect(readPendingWipes()).toEqual([])
    })

    it('keeps the data of the next user, also if a tab opens the database later', async () => {
      const otherTab = createWaitingTab()
      await data.clear(ANNA)
      await otherTab.readMe()
      await unblock(data, otherTab)
      await data.claim(me(BEN))
      await data.addOutbox(BEN, removal('b'), 2000)

      expect((await createLocalData().readOutbox(BEN))?.map((e) => e.change)).toEqual([
        removal('b'),
      ])
      expect(await otherTab.readMe()).toEqual(me(BEN))
    })
  })

  // A tab that the browser froze in the middle of a transaction: the database
  // opens, but nothing in it gets through (#559).
  describe.each<IDBTransactionMode>(['readwrite', 'readonly'])(
    'while a frozen tab holds a %s transaction',
    (mode) => {
      let release: () => void

      // Holds every store until release(), in the version the database has.
      async function holdTransaction() {
        const req = indexedDB.open(LOCAL_DATA_DB_NAME)
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
        const meta = db.transaction([...db.objectStoreNames], mode).objectStore('meta')
        let held = true
        // One request after the other keeps the transaction open.
        const next = () => {
          if (held) meta.get('me').onsuccess = next
          else db.close()
        }
        next()
        release = () => (held = false)
      }

      beforeEach(async () => {
        await fillForAnna()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        data = createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION, 10)
      })

      afterEach(() => release())

      it('goes on without the stored data, and has it once the transaction ended', async () => {
        await holdTransaction()
        const late = new Promise<void>((resolve) => data.onOpenedLate(resolve))

        expect(await data.readMe()).toBeNull()
        await data.claim(me(ANNA))
        expect(await data.addOutbox(ANNA, removal('b'), 2000)).toBeNull()
        release()
        await late

        expect(await data.readMe()).toEqual(me(ANNA))
        expect((await data.readOutbox(ANNA))?.map((e) => e.change)).toEqual([removal('a')])
      })

      it('goes on as well if a newer app version has upgraded the database', async () => {
        const newer = createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION + 1)
        await newer.readMe()
        await holdTransaction()

        expect(await data.readMe({ anyVersion: true })).toBeNull()
        await data.claim(me(ANNA))
        release()
      })
    },
  )

  describe('after a user signed out and the database could not be opened', () => {
    it('removes their data in the next tab before anyone reads it', async () => {
      await fillForAnna()
      addPendingWipe(ANNA)
      const nextTab = createLocalData()

      expect(await nextTab.readMe({ anyVersion: true })).toBeNull()
      expect(readPendingWipes()).toEqual([])
    })

    it('leaves the data of someone else alone', async () => {
      await fillForAnna()
      addPendingWipe(BEN)
      const nextTab = createLocalData()

      expect(await nextTab.readMe()).toEqual(me(ANNA))
      expect(await nextTab.readOutbox(ANNA)).toHaveLength(1)
      expect(readPendingWipes()).toEqual([])
    })

    it('lets nobody read their data while it cannot be removed', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await fillForAnna()
      addPendingWipe(ANNA)
      const nextTab = createLocalData()
      const clear = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => {
        throw new DOMException('disk full', 'QuotaExceededError')
      })

      expect(await nextTab.readMe()).toBeNull()
      expect(await nextTab.readGroups(ANNA)).toBeNull()
      expect(await nextTab.readOutbox(ANNA)).toBeNull()
      expect(clear).toHaveBeenCalled()
      expect(readPendingWipes()).toEqual([ANNA])

      // The next call tries again.
      clear.mockRestore()
      expect(await nextTab.readMe()).toBeNull()
      expect(readPendingWipes()).toEqual([])
    })

    it('removes their data when they sign in again on an open database', async () => {
      await fillForAnna()
      addPendingWipe(ANNA)

      await data.claim(me(ANNA))
      expect(await data.readOutbox(ANNA)).toEqual([])
      expect(readPendingWipes()).toEqual([])
      await data.addOutbox(ANNA, removal('new'), 2000)

      // The next opening leaves alone what came after.
      expect((await createLocalData().readOutbox(ANNA))?.map((e) => e.change)).toEqual([
        removal('new'),
      ])
    })
  })

  describe('without IndexedDB', () => {
    it('reads null, never throws and does not warn', async () => {
      const warn = vi.spyOn(console, 'warn')
      vi.stubGlobal('indexedDB', undefined)

      await expect(data.claim(me(ANNA))).resolves.toBeUndefined()
      await expect(data.writeItems(ANNA, LIST, [item('Milk')])).resolves.toBeUndefined()
      await expect(data.removeItems(ANNA, LIST)).resolves.toBeUndefined()
      await expect(data.clear()).resolves.toBeUndefined()
      expect(await data.readMe()).toBeNull()
      expect(await data.readItems(ANNA, LIST)).toBeNull()
      await expect(data.writeRecipeDraft(ANNA, draft(RECIPE, 'Soup'))).resolves.toBeUndefined()
      expect(await data.readRecipes(ANNA)).toBeNull()
      expect(await data.readRecipeDrafts(ANNA)).toBeNull()
      expect(await data.readSavedRecipes(ANNA)).toBeNull()
      expect(await data.syncSavedRecipes(ANNA, [], 0)).toBeNull()
      expect(await data.renewSavedRecipes(ANNA, [], 0)).toBeNull()
      expect(warn).not.toHaveBeenCalled()
    })

    it('tries again on the next call', async () => {
      vi.stubGlobal('indexedDB', undefined)
      expect(await data.readMe()).toBeNull()

      vi.stubGlobal('indexedDB', new IDBFactory())
      await data.claim(me(ANNA))

      expect(await data.readMe()).toEqual(me(ANNA))
    })
  })

  describe('when IndexedDB fails', () => {
    it('warns, reads null and never throws', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })

      await expect(data.claim(me(ANNA))).resolves.toBeUndefined()
      expect(await data.readMe()).toBeNull()
      expect(warn).toHaveBeenCalledWith('local data: read me failed', expect.any(DOMException))
    })
  })
})
